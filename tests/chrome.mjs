import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startBrowser, panelDriver } from './browser.mjs';

const iso = offset => {
  const date = new Date();
  date.setDate(date.getDate() - offset);
  return [date.getFullYear(),date.getMonth()+1,date.getDate()].join('-');
};
function bubble(direction, day, text) {
  return `<div data-id="${direction==='out'}_1234@lid_${day}">
    <div class="message-${direction}">
      <div class="copyable-text" data-pre-plain-text="[10:12 PM, ${iso(day)}] Private Name: ">
        <span class="selectable-text copyable-text"><span>${text}</span></span>
      </div><time>10:12</time>
    </div></div>`;
}
const chat = `<!doctype html><html><meta charset="utf-8"><body>
  <button id="launch">Test toolbar click</button>
  <aside>${bubble('in',0,'other chat')}</aside>
  <main id="main"><header><span title="Maa">Maa</span></header>
  ${bubble('in',4,'too old')}
  ${bubble('in',2,'I finally signed up for music lessons!')}
  ${bubble('out',1,'Maa! When do you start?')}
  ${bubble('in',0,'Just got back from my first class <img alt="😊">')}
  <footer contenteditable>Unsent text</footer></main></body></html>`;
const suggestions = { brief: 'How was it, Maa? 😊', personal: 'Maa, you did it! What was the first song they taught you?',
  mention: 'Ask about her favorite part of the class. It gives her room to tell you the story.' };
// Current Web layout has nested text spans, opaque row IDs and no message-in/out classes.
function modernRow(id, side, text, offset = 0, tail = '') {
  return `<div role="row"><div data-id="${id}"><div data-virtualized>
    <div data-testid="msg-container" style="width:40%;margin-${side}:auto">
      ${tail && `<span data-icon="tail-${tail}"></span>`}
      <div data-testid="quoted-message"><span class="selectable-text">Quoted text</span></div>
      <div data-pre-plain-text="[2:10 PM, ${iso(offset)}] Private Name: ">
        <span class="selectable-text copyable-text" data-testid="selectable-text">
          <span class="selectable-text copyable-text" data-testid="selectable-text">${text}</span>
          <span data-testid="msg-meta">2:10 PM</span>
        </span>
      </div>
    </div></div></div></div>`;
}
const media = '<div role="row"><div data-id="xyz"><div data-testid="media-album"></div></div></div>';
const modern = `<header><span title="Friend">Friend</span></header>
  ${modernRow('a','right','Hello',0,'in')}
  ${modernRow('b','right','Free on Saturday?')}
  ${modernRow('c','left','Let me check',0,'out')}
  ${modernRow('d','left','Yes!')}
  ${media}
  <footer><div contenteditable="true"><p class="selectable-text">Private draft</p></div></footer>`;
await mkdir('test-results',{recursive:true});
const { context, close } = await startBrowser();
try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:5000});
  const page = context.pages()[0];
  await context.route('**/*', route => route.request().url() === 'https://web.whatsapp.com/' ?
    route.fulfill({ contentType:'text/html', body: chat }) : route.abort());
  await page.goto('https://web.whatsapp.com/');
  const launch = () => page.click('#launch',{timeout:5000});
  await launch();
  const { send, evaluate, waitFor, events, screenshot, click, value } =
    await panelDriver(page,worker.url().replace('worker.js','panel.html'));
  const errors = [];
  const calls = [];
  let mode = 'ok';
  events.set('Runtime.exceptionThrown', e => errors.push(e.exceptionDetails.text));
  await send('Runtime.enable');
  events.set('Fetch.requestPaused', async e => {
    const {requestId, request} = e;
    calls.push(request);
    if (mode === 'hold') return;
    const response = JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(suggestions)}}]});
    await send('Fetch.fulfillRequest',{requestId,responseCode:mode==='auth'?403:200,
      responseHeaders:[{name:'content-type',value:'application/json'}], body:Buffer.from(response).toString('base64')});
  });
  await send('Fetch.enable',{patterns:[{urlPattern:'https://api.sarvam.ai/*'}]});
  await waitFor('document.querySelectorAll(".line").length===3');
  assert.equal(await evaluate('document.getElementById("name").textContent'),'Maa');
  assert.equal(await evaluate('document.querySelector("#context").open'),true);
  assert.equal(calls.length,0);
  await screenshot('review');
  console.log('PASS • native side panel, scoped capture, no requests before setup');
  await click('#ask');
  await screenshot('settings');
  await evaluate(`(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['UNRELATED=ignore\\nSARVAM_API_KEY=fixture-only'], '.env'));
    const input = document.querySelector('#env');
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
  })()`);
  await waitFor('!document.querySelector("#importStatus").hidden');
  assert.equal(await evaluate('document.querySelector("#key").value'), '');
  assert.equal(await evaluate('document.querySelector("#env").files.length'), 0);
  await click('button[type=submit]');
  await waitFor('document.getElementById("settings").hidden');
  assert.equal(calls.length,0);
  await launch();
  await waitFor('!document.querySelector("#result").hidden');
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://api.sarvam.ai/v2/chat/completions');
  assert.equal(calls[0].headers['api-subscription-key'],'fixture-only');
  const payload=JSON.parse(calls[0].postData);
  assert.equal(payload.model,'sarvam-105b-conversations');
  assert.deepEqual(JSON.parse(payload.messages[1].content),{tone:'Natural',messages:[
    {from:'them',text:'I finally signed up for music lessons!'},
    {from:'me',text:'Maa! When do you start?'},
    {from:'them',text:'Just got back from my first class 😊'}
  ]});
  await screenshot('suggestions');
  assert.equal(await evaluate('document.querySelector("#mention").textContent'),suggestions.mention);
  await value('.draft','An edit');
  await click('.copy');
  await waitFor('document.querySelector(".copy span").textContent==="Copied"');
  console.log('PASS • second click, filtered JSON payload, two editable replies, copy and follow-up');
  await click('#configure');
  await click('#automatic');
  await click('button[type=submit]');
  await waitFor('document.getElementById("settings").hidden');
  await launch();
  await waitFor('document.querySelector("#context").open');
  assert.equal(calls.length,1);
  await click('.line button');
  await evaluate('document.querySelector(".line textarea").value="Edited";document.querySelector(".line textarea").dispatchEvent(new Event("input"))');
  mode = 'auth';
  await click('#ask');
  await waitFor('document.getElementById("problem").textContent.includes("key")');
  const edited = JSON.parse(JSON.parse(calls.at(-1).postData).messages[1].content);
  assert.equal(edited.messages.length,2);
  assert.deepEqual(edited.messages[0],{from:'me',text:'Edited'});
  console.log('PASS • manual review, redaction, editing, authentication recovery');
  mode = 'hold';
  await click('#ask');
  await waitFor('!document.querySelector("#loading").hidden');
  await page.evaluate(()=>document.querySelector('header span').title='Riya');
  await waitFor('document.getElementById("guide").innerText.includes("cleared")');
  assert.equal(await evaluate('document.querySelectorAll(".draft,.line").length'),0);
  assert.equal(await evaluate('document.body.textContent.includes("Maa")'),false);
  const local = await worker.evaluate(()=>chrome.storage.local.get());
  const session = await worker.evaluate(()=>chrome.storage.session.get());
  assert.deepEqual(local, {automatic:false,tone:'Natural'});
  assert.deepEqual(session,{key:'fixture-only'});
  console.log('PASS • switching chats aborts a pending request and leaves no excerpt in storage');
  const setChat = html => page.locator('#main').evaluate((el, html) => { el.innerHTML = html; }, html);
  const reviewed = () => evaluate(`Array.from(document.querySelectorAll('.line'),
    row => [row.querySelector('select').value, row.querySelector('textarea').value])`);
  const before = calls.length;
  await setChat(modern);
  await click('#start');
  await waitFor('document.querySelectorAll(".line").length===4');
  assert.deepEqual(await reviewed(), [['them','Hello'],['them','Free on Saturday?'],['me','Let me check'],['me','Yes!']]);
  await click('#reread');
  await waitFor('document.querySelectorAll(".line").length===4');
  assert.equal(calls.length,before);
  await page.locator('[data-id="d"]').evaluate(el => el.dataset.id='recycled');
  await waitFor('!document.querySelector("#empty").hidden');
  console.log('PASS • Read current chat handles opaque IDs, nested text, speaker alignment, albums and recycled rows');
  await setChat('<header></header>'+media);
  await click('#start');
  await waitFor('document.querySelector("#guide").innerText.includes("media")');
  await click('#start');
  await waitFor('!document.querySelector("#reading").hidden');
  await setChat('<header></header>'+modernRow('older','right','Earlier message',7,'in'));
  await waitFor('document.querySelector("#context").open');
  assert.deepEqual(await reviewed(),[['them','Earlier message']]);
  await click('#reread');
  await waitFor('document.querySelector("#context").open');
  assert.deepEqual(await reviewed(),[['them','Earlier message']]);
  await click('#configure');
  await click('#automatic');
  await click('button[type=submit]');
  await waitFor('document.getElementById("settings").hidden');
  await launch();
  await waitFor('document.querySelector("#welcome").innerText==="No recent text"');
  assert.deepEqual(await reviewed(),[]);
  assert.equal(await evaluate('document.querySelector("#start").innerText.trim()'),'Read current chat');
  await click('#start');
  await waitFor('document.querySelector("#context").open');
  assert.deepEqual(await reviewed(),[['them','Earlier message']]);
  assert.match(await evaluate('document.querySelector("#notice").innerText'),/older or undated/);
  assert.equal(calls.length,before);
  await click('#clear');
  console.log('PASS • media-only guidance, delayed rendering and explicit review of older text');
  await click('#example');
  await screenshot('example');
  await click('#endExample');
  await screenshot('empty');
  await click('#manual');
  await value('#pasted','Me: Hi\nThem: Hello!');
  await click('#preview');
  assert.equal(await evaluate('document.querySelectorAll(".line").length'),2);
  await click('#configure');
  await click('#forget');
  await waitFor('document.getElementById("settings").hidden');
  assert.deepEqual(await worker.evaluate(()=>chrome.storage.session.get()), {});
  assert.deepEqual(errors,[]);
  console.log('PASS • example chat, paste fallback, forget key');
} finally { await close(); }
