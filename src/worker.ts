// An already open panel needs a fresh click too. Keep only the tab ID, never an excerpt.
// Consume once so opening a panel from Chrome's menu/session restore cannot forward a chat.
const clicks = new Map<number, { tabId: number; at: number }>();

function onClick(tab: chrome.tabs.Tab) {
  if (tab.id === undefined) return;
  const windowId = tab.windowId;
  clicks.set(windowId, { tabId: tab.id, at: Date.now() });
  void chrome.sidePanel.open({ windowId }).catch(() => clicks.delete(windowId));
  // A new panel picks up the pending click in its own startup handler.
  void chrome.runtime.sendMessage({ type: 'wingman-click', windowId }).catch(() => {});
}

chrome.action.onClicked.addListener(onClick);
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL('panel.html') || message?.type !== 'consume-click') return;
  const click = clicks.get(message.windowId);
  clicks.delete(message.windowId);
  respond(click && Date.now() - click.at < 5000 ? click.tabId : null);
});
