// The calls of one connection that chooses for residents, for the visits that are only simulated.
import { isOwnComputer } from '../public/js/address.mjs';

// Never include the admin cookie, follow a redirect with a key, or echo a remote response in an error.
export function exchange(origin, secret, fetcher = fetch) {
  const url = new URL(origin);
  const local = url.protocol === 'http:' && isOwnComputer(url.hostname);
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('請填寫紀元的安全網址或本機網址。');
  }
  if (!secret) throw new Error('缺少鑰匙。');
  return async (operation, input) => {
    const body = JSON.stringify(input);
    const post = async () => {
      const response = await fetcher(`${url.origin}/agent/v1/life_${operation}`, {
        method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, body,
      });
      if (!response.ok && response.status < 500) return { refused: response.status };
      if (!response.ok) throw new Error('暫時無法確認。');
      return response.json();
    };
    const retry = () => {
      if (operation === 'commit') return post();
      throw new Error('連線中斷，請到居民頁核對最後的進度。');
    };
    const answer = await post().catch(retry);
    if (answer.refused === 429) throw new Error('短時間內來得太多次，請稍後再試。');
    if (answer.refused) throw new Error('無法繼續，請看紀元有沒有暫停、居民可不可以活動，再看鑰匙對不對。');
    return answer;
  };
}

// Stop between confirmed actions. Do not abandon a previously reserved action mid-write.
export function pauseBetween(seconds, signal) {
  return () => new Promise((resolve) => {
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    const timer = setTimeout(done, seconds * 1000);
    signal.addEventListener('abort', done, { once: true });
    if (signal.aborted) done();
  });
}

const reasons = {
  complete: '這次要走的都走完了。', stopped: '已經停下。', unconfirmed: '有一步還沒回顧，要由原來的工具接著做，進度留著。',
  budget_end: '步數用完了。', busy: '別的 AI 正在陪他。', resting: '居民正在休息。', closed: '居民還沒開始活動。',
  no_match: '現在沒有居民在等。', release_failed: '進度存好了，但不確定居民有沒有空出來。',
};
export const visitReason = (status) => reasons[status] ?? '暫時無法繼續，請看居民近況。';
