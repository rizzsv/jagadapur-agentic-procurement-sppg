/** Somebody outside who never answers must not hold a row lock, or the queue. */
export async function withDeadline<T>(
  answer: Promise<T>,
  { deadlineMs, who }: { deadlineMs: number; who: string },
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${who} tidak menjawab dalam ${String(deadlineMs / 1_000)} detik.`));
    }, deadlineMs);
  });
  try {
    return await Promise.race([answer, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
