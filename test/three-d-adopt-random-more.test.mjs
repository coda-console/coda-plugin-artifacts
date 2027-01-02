// 后一百颗：和 three-d-adopt-random.test.mjs 是同一套。每一步都等真的计时器，两百颗放一份里，机器一忙就跑过时限。
process.env.SEED ??= '101';
await import('./three-d-adopt-random.test.mjs');
