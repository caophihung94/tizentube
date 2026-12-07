(function () {
  if (typeof globalThis !== 'undefined' && globalThis.__ttBlockerInstalled) {
    return;
  }

  const BLOCKLIST = /*__BLOCKLIST_START__*/{ channels: [], keywords: [] }/*__BLOCKLIST_END__*/;

  const blockedChannels = (BLOCKLIST.channels || [])
    .map((entry) => String(entry).trim().toLowerCase())
    .filter(Boolean);
  const blockedKeywords = (BLOCKLIST.keywords || [])
    .map((entry) => String(entry).trim().toLowerCase())
    .filter(Boolean);

  if (blockedChannels.length === 0 && blockedKeywords.length === 0) {
    return;
  }

  const ITEM_KEYS = [
    'tileRenderer',
    'gridVideoRenderer',
    'videoRenderer',
    'compactVideoRenderer',
    'playlistVideoRenderer',
    'endScreenVideoRenderer',
    'lockupViewModel',
    'shortsLockupViewModel'
  ];

  function collectText(node, output) {
    if (!node || typeof node !== 'object') {
      return;
    }
    if (typeof node.simpleText === 'string') {
      output.push(node.simpleText);
    }
    if (typeof node.content === 'string') {
      output.push(node.content);
    }
    if (Array.isArray(node.runs)) {
      const joined = node.runs.map((run) => (run && run.text ? run.text : '')).join('');
      if (joined) {
        output.push(joined);
      }
    }
  }

  function collectChannelSignals(node, output, depth) {
    if (!node || typeof node !== 'object' || depth > 8) {
      return;
    }
    if (Array.isArray(node)) {
      for (let idx = 0; idx < node.length; idx += 1) {
        collectChannelSignals(node[idx], output, depth + 1);
      }
      return;
    }
    if (typeof node.browseId === 'string' && node.browseId.startsWith('UC')) {
      output.push(node.browseId);
    }
    if (typeof node.canonicalBaseUrl === 'string' && node.canonicalBaseUrl) {
      output.push(node.canonicalBaseUrl);
    }
    if (node.longBylineText) {
      collectText(node.longBylineText, output);
    }
    if (node.shortBylineText) {
      collectText(node.shortBylineText, output);
    }
    if (node.ownerText) {
      collectText(node.ownerText, output);
    }
    if (node.tileMetadataRenderer && Array.isArray(node.tileMetadataRenderer.lines)) {
      const lines = node.tileMetadataRenderer.lines;
      for (let idx = 0; idx < lines.length; idx += 1) {
        collectChannelSignals(lines[idx], output, depth + 1);
      }
    }
    if (node.lineRenderer && Array.isArray(node.lineRenderer.items)) {
      const items = node.lineRenderer.items;
      for (let idx = 0; idx < items.length; idx += 1) {
        const lineItem = items[idx] && items[idx].lineItemRenderer;
        if (lineItem && lineItem.text) {
          collectText(lineItem.text, output);
        }
      }
    }
    const keys = Object.keys(node);
    for (let idx = 0; idx < keys.length; idx += 1) {
      const key = keys[idx];
      if (key === 'title' || key === 'headline' || key === 'accessibility') {
        continue;
      }
      collectChannelSignals(node[key], output, depth + 1);
    }
  }

  function collectTitleSignals(node, output, depth) {
    if (!node || typeof node !== 'object' || depth > 8) {
      return;
    }
    if (Array.isArray(node)) {
      for (let idx = 0; idx < node.length; idx += 1) {
        collectTitleSignals(node[idx], output, depth + 1);
      }
      return;
    }
    if (node.title) {
      collectText(node.title, output);
    }
    if (node.headline) {
      collectText(node.headline, output);
    }
    if (typeof node.label === 'string') {
      output.push(node.label);
    }
    const keys = Object.keys(node);
    for (let idx = 0; idx < keys.length; idx += 1) {
      collectTitleSignals(node[keys[idx]], output, depth + 1);
    }
  }

  function unwrapVideoItem(entry) {
    if (!entry || typeof entry !== 'object') {
      return null;
    }
    const target = entry.richItemRenderer && entry.richItemRenderer.content
      ? entry.richItemRenderer.content
      : entry;
    for (let idx = 0; idx < ITEM_KEYS.length; idx += 1) {
      const key = ITEM_KEYS[idx];
      if (target[key] && typeof target[key] === 'object') {
        return target[key];
      }
    }
    return null;
  }

  function isBlockedItem(entry) {
    const item = unwrapVideoItem(entry);
    if (!item) {
      return false;
    }

    if (blockedChannels.length > 0) {
      const channelSignals = [];
      collectChannelSignals(item, channelSignals, 0);
      for (let sigIdx = 0; sigIdx < channelSignals.length; sigIdx += 1) {
        const lower = channelSignals[sigIdx].toLowerCase();
        for (let chanIdx = 0; chanIdx < blockedChannels.length; chanIdx += 1) {
          const blocked = blockedChannels[chanIdx];
          const normalized = blocked.startsWith('@') ? '/' + blocked : blocked;
          if (lower === blocked || lower === normalized || lower.includes(blocked)) {
            return true;
          }
        }
      }
    }

    if (blockedKeywords.length > 0) {
      const titleSignals = [];
      collectTitleSignals(item, titleSignals, 0);
      for (let sigIdx = 0; sigIdx < titleSignals.length; sigIdx += 1) {
        const lower = titleSignals[sigIdx].toLowerCase();
        for (let kwIdx = 0; kwIdx < blockedKeywords.length; kwIdx += 1) {
          if (lower.includes(blockedKeywords[kwIdx])) {
            return true;
          }
        }
      }
    }

    return false;
  }

  function filterTree(node) {
    if (!node || typeof node !== 'object') {
      return node;
    }
    if (Array.isArray(node)) {
      const kept = [];
      for (let idx = 0; idx < node.length; idx += 1) {
        const current = node[idx];
        if (!isBlockedItem(current)) {
          kept.push(filterTree(current));
        }
      }
      return kept;
    }
    const keys = Object.keys(node);
    for (let idx = 0; idx < keys.length; idx += 1) {
      const key = keys[idx];
      node[key] = filterTree(node[key]);
    }
    return node;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { filterTree, isBlockedItem };
  }

  if (typeof globalThis === 'undefined' || !globalThis.JSON) {
    return;
  }

  globalThis.__ttBlockerInstalled = true;

  const originalParse = globalThis.JSON.parse;
  const wrappedParse = function () {
    const parsed = originalParse.apply(this, arguments);
    try {
      return filterTree(parsed);
    } catch (_err) {
      return parsed;
    }
  };
  globalThis.JSON.parse = wrappedParse;

  if (typeof Response !== 'undefined' && Response.prototype && Response.prototype.json) {
    const originalResponseJson = Response.prototype.json;
    Response.prototype.json = function () {
      return originalResponseJson.apply(this, arguments).then((data) => {
        try {
          return filterTree(data);
        } catch (_err) {
          return data;
        }
      });
    };
  }
})();
