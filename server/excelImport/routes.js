const { createExcelImport } = require('./service');
function registerExcelImport(app, deps) {
  const { auth, assistant, runTurn } = deps;
  const service = createExcelImport(deps);
  function route(method, path, handler) {
    app[method]('/api/excel-import' + path, auth, async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      try {
        if (!['manager', 'admin'].includes(req.user.role))
          return res.status(403).json({ msg: 'Импорт доступен владельцу аккаунта.' });
        const data = await handler(req.user.id, req.body || {});
        res.json(data);
      } catch (e) {
        if (e.status >= 400 && e.status < 500)
          return res.status(e.status).json({ msg: e.message, code: e.code });
        if (['23505', '55P03', '40001', '40P01'].includes(e.code))
          return res.status(409).json({ msg: 'Данные изменились. Повторите сверку.' });
        console.error('Excel import', path, e.code || e.name);
        res.status(503).json({
          msg:
            path === '/suggest'
              ? 'Агент не ответил. Выберите столбцы вручную.'
              : 'Не удалось получить результат. Проверьте историю импорта перед повтором.',
        });
      }
    });
  }
  route('get', '', (id) => service.info(id));
  route('post', '/suggest', async (userId, { structure, requestId }) => {
    await service.owner(userId);
    return assistant.suggestExcel({ userId, structure, requestId, runTurn });
  });
  route('post', '/history', (id, { before }) => service.history(id, before));
  route('post', '/preview', (id, { input }) => service.preview(id, input));
  route('post', '/commit', (id, { input, token }) => service.commit(id, input, token));
  route('post', '/undo', (id, { batch }) => service.undo(id, batch));
  return service;
}
module.exports = { registerExcelImport };
