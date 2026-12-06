#!/usr/bin/env python3
"""Prepare WuzAPI updates without restarting services or opening live sessions."""
import argparse
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile


class Preparer:
    def __init__(self, source=Path('/opt/wuzapi-src'), app=Path('/opt/wuzapi'),
                 state=Path('/var/lib/wuzapi-update')):
        self.source, self.app, self.state = source, app, state
        self.current = ''
        self.log = None

    def run(self, args, capture=False, timeout=900):
        result = subprocess.run(args, stdout=subprocess.PIPE if capture else self.log,
                                stderr=self.log, text=True, timeout=timeout,
                                env={**os.environ, 'DOCKER_BUILDKIT': '0'})
        if result.returncode:
            raise RuntimeError(f'{args[0]} завершился с кодом {result.returncode}; подробности в prepare.log')
        return result.stdout.strip() if capture else None

    def status(self, ok, message, **extra):
        value = {'ok': ok, 'message': message, 'commit': self.current[:7],
                 'at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
                 'mode': 'prepare', 'applied': False, **extra}
        target = self.state / 'status.json'
        temporary = target.with_suffix('.json.tmp')
        temporary.write_text(json.dumps(value, ensure_ascii=False))
        temporary.chmod(0o644)
        temporary.replace(target)

    def prepare(self, force=False, rebuild=False):
        self.state.mkdir(parents=True, exist_ok=True, mode=0o755)
        private = self.state / 'prepared'
        private.mkdir(exist_ok=True, mode=0o700)
        private.chmod(0o700)
        log_path = private / 'prepare.log'
        with log_path.open('a') as self.log:
            log_path.chmod(0o600)
            return self._prepare(private, force, rebuild)

    def _prepare(self, private, force, rebuild):
        stage = None
        registered = False
        try:
            self.current = self.run(['git', '-C', str(self.source), 'rev-parse', 'HEAD'], True)
            if rebuild:
                revision = self.current
            else:
                self.run(['git', '-C', str(self.source), 'fetch', '--quiet', '--no-tags', 'origin', 'main'], timeout=120)
                revision = self.run(['git', '-C', str(self.source), 'rev-parse', 'FETCH_HEAD'], True)
            if revision == self.current and not force and not rebuild:
                self.status(True, 'Обновлений нет. Работающие сессии не изменялись.')
                return 0
            patch = self.app / 'wuzapi-local.patch'
            patch_hash = hashlib.sha256(patch.read_bytes()).hexdigest()
            # A separate worktree contains all patch conflicts and build outputs.
            stage = Path(tempfile.mkdtemp(prefix='source-', dir=private))
            self.run(['git', '-C', str(self.source), 'worktree', 'add', '--detach', str(stage), revision])
            registered = True
            self.run(['git', '-C', str(stage), 'apply', '--3way', str(patch)])
            tag = f'finuchet/wuzapi:prepared-{revision[:12]}-{patch_hash[:8]}'
            builder = tag + '-builder'
            limits = ['--memory=1g', '--memory-swap=1536m', '--cpu-period=100000', '--cpu-quota=100000']
            self.run(['docker', 'build', *limits, '--tag', tag, str(stage)])
            user = self.run(['docker', 'image', 'inspect', '--format', '{{.Config.User}}', tag], True)
            if not user or user.split(':')[0] in ('0', 'root'):
                raise RuntimeError('Подготовленный образ запускается от root; применение запрещено')
            self.run(['docker', 'build', *limits, '--target', 'builder', '--tag', builder, str(stage)])
            isolated = ['docker', 'run', '--rm', '--network=none', '--memory=1g',
                        '--memory-swap=1536m', '--cpus=1', '-e', 'GOMAXPROCS=1',
                        '-e', 'GOMEMLIMIT=640MiB', '-e', 'GOPROXY=off', '-e', 'GOSUMDB=off', builder]
            self.run([*isolated, 'go', 'test', '-race', '-p', '1', '-count=1', './...'])
            self.run([*isolated, 'go', 'vet', './...'])
            image = self.run(['docker', 'image', 'inspect', '--format', '{{.Id}}', tag], True)
            manifest = {'source': revision, 'patchSha256': patch_hash, 'image': image, 'tag': tag,
                        'tests': 'Go race tests and vet; SQLite; no live sessions; PostgreSQL clone required before activation'}
            manifest_path = private / 'ready.json'
            temporary = manifest_path.with_suffix('.json.tmp')
            temporary.write_text(json.dumps(manifest))
            temporary.chmod(0o600)
            temporary.replace(manifest_path)
            self.status(True, f'Версия {revision[:7]} подготовлена и проверена. Переключение выполняется отдельно; рабочие сессии не изменялись.',
                        preparedCommit=revision[:7])
            return 0
        except Exception as error:
            # Never include subprocess output: it may contain private identifiers.
            message = str(error) if isinstance(error, RuntimeError) else type(error).__name__
            self.status(False, f'Подготовка обновления остановлена: {message}. Рабочий сервис не изменялся.')
            return 1
        finally:
            if registered:
                # Only this task's disposable worktree; never clean/reset live sources.
                try:
                    self.run(['git', '-C', str(self.source), 'worktree', 'remove', '--force', str(stage)], timeout=30)
                except Exception:
                    pass
            elif stage is not None:
                try:
                    stage.rmdir()
                except OSError:
                    pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--prepare', action='store_true', help='Подготовить обновление без переключения сервиса (по умолчанию)')
    parser.add_argument('--force', action='store_true', help='Повторно проверить ту же версию; не переключать сервис')
    parser.add_argument('--rebuild', action='store_true', help='Проверить текущие исходники с патчем без получения новой версии')
    args = parser.parse_args()
    with open('/run/wuzapi-update.lock', 'a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print('Другая проверка обновления уже выполняется.')
            return 1
        return Preparer().prepare(force=args.force, rebuild=args.rebuild)


if __name__ == '__main__':
    raise SystemExit(main())
