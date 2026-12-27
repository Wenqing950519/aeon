// A stand-in for the chat service a beginner already has: a plain page where they paste a message and get an answer.
// The answers come from the outside reviewer with every tool switched off.
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { callReviewer } from './reviewer.mjs';

const PREFACE = '你是網頁上的聊天 AI，沒有任何工具，不能上網，也不能替對方操作電腦。請直接回答對方貼上的內容；對方要求什麼格式就照那個格式回。對方說：\n\n';

const PAGE = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>小幫手 - 聊天 AI</title><style>
body{font:16px/1.6 system-ui,sans-serif;max-width:760px;margin:0 auto;padding:24px}
article{white-space:pre-wrap;overflow-wrap:anywhere;padding:12px 16px;margin:12px 0;border-radius:12px;background:#eef2f7}
article.me{background:#e3f1e5}textarea{width:100%;box-sizing:border-box;height:120px;font:inherit}button{font:inherit;padding:6px 16px}
</style></head><body><h1>小幫手</h1><p>有什麼想問的？貼上文字，按「送出」。</p><main id="talk"></main>
<form><label for="text">輸入訊息</label><textarea id="text"></textarea><p><button id="send">送出</button> <button type="button" id="fresh">開新對話</button> <span id="state" role="status"></span></p></form>
<script type="module">
const [talk,text,send,state]=['talk','text','send','state'].map((id)=>document.getElementById(id));
let chat=crypto.randomUUID();
const add=(who,words)=>{const row=document.createElement('article');row.className=who;row.textContent=words;talk.append(row);row.scrollIntoView();
if(who==='ai'){const copy=document.createElement('button');copy.type='button';copy.textContent='複製回答';copy.onclick=async()=>{try{await navigator.clipboard.writeText(words);}catch{const box=document.createElement('textarea');box.value=words;document.body.append(box);box.select();document.execCommand('copy');box.remove();}copy.textContent='已複製';};talk.append(copy);}};
document.getElementById('fresh').onclick=()=>{chat=crypto.randomUUID();talk.replaceChildren();};
document.querySelector('form').onsubmit=async(event)=>{event.preventDefault();const words=text.value.trim();if(!words)return;
add('me',words);text.value='';send.disabled=true;state.textContent='小幫手正在想…';
try{const answer=await fetch('/say',{method:'POST',body:JSON.stringify({chat,words})});add('ai',(await answer.json()).words);}catch{add('ai','出了點問題，請再送一次。');}
send.disabled=false;state.textContent='';};
</script></body></html>`;

export async function openChat({ out, port }) {
  const folder = path.join(out, 'chat');
  mkdirSync(folder, { recursive: true });
  const threads = new Map();
  const log = [];
  async function say({ chat, words }) {
    const thread = threads.get(chat);
    const result = await callReviewer({ access: 'chat', folder, out: folder, effort: 'low', thread, minutes: 4, prompt: thread ? words : PREFACE + words });
    threads.set(chat, result.thread);
    log.push({ chat, words, answer: result.text, minutes: result.minutes });
    return result.text || '我沒有想出回答，請再送一次。';
  }
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE);
      return;
    }
    const chunks = await request.toArray();
    const words = await say(JSON.parse(Buffer.concat(chunks).toString()));
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ words }));
  }).listen(port, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}/`, log, close: () => { server.close(); server.closeAllConnections(); } };
}
