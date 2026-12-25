import { chromium } from 'playwright';
import { cp, readFile, writeFile, mkdtemp, appendFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function startBrowser() {
  // Playwright can't press native toolbar icons. Only this disposable copy gets a
  // stand-in click handler and a host grant on the intercepted fixture origin.
  const path = await mkdtemp(join(tmpdir(), 'wingman-test-'));
  await cp('dist', path, { recursive: true });
  const manifest = JSON.parse(await readFile(join(path, 'manifest.json')));
  manifest.host_permissions.push('https://web.whatsapp.com/*');
  manifest.content_scripts = [{matches:['https://web.whatsapp.com/*'], js:['launcher.js']}];
  await writeFile(join(path, 'manifest.json'), JSON.stringify(manifest));
  await writeFile(join(path, 'launcher.js'), `document.querySelector('#launch').onclick = () => chrome.runtime.sendMessage('test-click');`);
  await appendFile(join(path, 'worker.js'), `
    chrome.runtime.onMessage.addListener((msg, sender) => {
      if (msg === 'test-click') onClick(sender.tab);
    });
  `);
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true, viewport: { width: 1280, height: 920 },
    args: [`--disable-extensions-except=${path}`, `--load-extension=${path}`]
  });
  return { context, async close() { await context.close(); await rm(path, {recursive: true, force: true}); } };
}

// Playwright does not enumerate Chrome's SIDE_PANEL as a tab. Target this
// extension's page through the test browser's DevTools session instead.
export async function panelDriver(page, url) {
  const cdp = await page.context().newCDPSession(page);
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    const { targetInfos } = await cdp.send('Target.getTargets');
    target = targetInfos.find(t => t.url === url);
    if (!target) await page.waitForTimeout(60);
  }
  if (!target) throw new Error('Side panel did not open');
  const { sessionId } = await cdp.send('Target.attachToTarget', {targetId:target.targetId});
  const pending = new Map();
  const events = new Map();
  let seq = 0;
  cdp.on('Target.receivedMessageFromTarget', event => {
    if (event.sessionId !== sessionId) return;
    const message = JSON.parse(event.message);
    if (message.id) {
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    } else events.get(message.method)?.(message.params);
  });
  function send(method, params = {}) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(()=>reject(new Error('Timeout ' + method)),5000);
      pending.set(id, message => {
        clearTimeout(timer);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      });
      cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({id, method, params}) }).catch(reject);
    });
  }
  async function evaluate(expression) {
    const {result,exceptionDetails} = await send('Runtime.evaluate', {expression, returnByValue:true,awaitPromise:true,userGesture:true});
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description);
    return result.value;
  }
  async function waitFor(expression) {
    for (let i = 0; i < 75; i++) {
      if (await evaluate(expression)) return;
      await page.waitForTimeout(60);
    }
    throw new Error('Timeout ' + expression + ' ' + await evaluate('document.body.innerText'));
  }
  async function screenshot(name) {
    const {data} = await send('Page.captureScreenshot', {captureBeyondViewport:true,format:'png'});
    await writeFile(`test-results/${name}.png`,Buffer.from(data,'base64'));
  }
  const click = selector => evaluate(`document.querySelector('${selector}').click()`);
  const value = (selector, value) => evaluate(`document.querySelector('${selector}').value=${JSON.stringify(value)}`);
  return {send,evaluate,waitFor,events,screenshot,click,value};
}
