// Background Service Worker for Inline Define & Pronounce Extension

// Initialize context menu items on install or update
chrome.runtime.onInstalled.addListener(() => {
  // Clear any existing menu items first
  chrome.contextMenus.removeAll(() => {
    // Main "Define & Pronounce" context menu item for selected text
    chrome.contextMenus.create({
      id: "inline-define-pronounce",
      title: "Define & Pronounce \"%s\"",
      contexts: ["selection"]
    });

    // Quick "Pronounce Only" menu item
    chrome.contextMenus.create({
      id: "inline-pronounce-only",
      title: "🔊 Pronounce \"%s\"",
      contexts: ["selection"]
    });
  });
});

// Handle context menu clicks
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab || !tab.id) return;
  const selectionText = info.selectionText ? info.selectionText.trim() : "";
  if (!selectionText) return;

  const actionType = info.menuItemId === "inline-pronounce-only" ? "PRONOUNCE_ONLY" : "DEFINE_PRONOUNCE";

  // Send message to content script in the active tab
  chrome.tabs.sendMessage(tab.id, {
    action: actionType,
    text: selectionText
  }).catch((err) => {
    console.warn("Content script not reachable, injecting fallback script...", err);
    // If content script was not injected yet (e.g. page loaded before extension installed), inject it
    chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"]
    }).then(() => {
      // Retry sending message
      setTimeout(() => {
        chrome.tabs.sendMessage(tab.id, {
          action: actionType,
          text: selectionText
        });
      }, 100);
    }).catch(e => console.error("Could not inject content script:", e));
  });
});

// Listen for messages from content script or popup if needed
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "GET_SETTINGS") {
    chrome.storage.local.get(["speechRate", "speechPitch", "preferredVoice", "autoSpeak"], (items) => {
      sendResponse(items);
    });
    return true; // Keep channel open for async response
  }
});
