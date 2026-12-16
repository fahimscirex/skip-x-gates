// Toolbar click: run the unlock on the current tab (works on any site via activeTab).
// Known gate hosts also run it automatically via the content script in the manifest.
// The __UNLOCK_MANUAL flag tells unlock.js this was a click (so it runs anywhere and may alert).
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => { window.__UNLOCK_MANUAL = true; } });
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['unlock.js'] });
});
