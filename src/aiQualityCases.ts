export const groupQualityCases = <T extends { id?: number | string; run_id?: string | null; turn_id?: string | null }>(signals: T[]) => {
  const cases = new Map<string, { key: string; signals: T[] }>();
  signals.forEach((signal,index) => {
    // Старые одинаковые обезличенные вопросы могут принадлежать разным людям.
    const key = signal.run_id ? `run:${signal.run_id}` : signal.turn_id ? `turn:${signal.turn_id}` : `signal:${signal.id ?? index}`;
    if (!cases.has(key)) cases.set(key,{key,signals:[]});
    cases.get(key)!.signals.push(signal);
  });
  return [...cases.values()];
};
