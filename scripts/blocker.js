(function () {
  if (typeof globalThis !== 'undefined' && globalThis.__ttBlockerInstalled) {
    return;
  }

  const BLOCKLIST = /*__BLOCKLIST_START__*/{ channels: [], keywords: [] }/*__BLOCKLIST_END__*/;

  const norm = (str) => String(str).normalize('NFC').trim().toLowerCase();

  const blockedChannels = (BLOCKLIST.channels || [])
    .map(norm)
    .filter(Boolean)
    .map((raw) => ({
      raw,
      slashHandle: raw.startsWith('@') ? '/' + raw : null,
      isId: /^uc[a-z0-9_-]{20,}$/.test(raw)
    }));

  const blockedKeywords = (BLOCKLIST.keywords || [])
    .map(norm)
    .filter(Boolean);

  const ITEM_KEYS = [
    'tileRenderer',
    'gridVideoRenderer',
    'videoRenderer',
    'compactVideoRenderer',
    'playlistVideoRenderer',
    'endScreenVideoRenderer',
    'channelRenderer',
    'compactChannelRenderer',
    'lockupViewModel'
  ];

  // Bỏ qua các nhánh dữ liệu nặng không chứa thông tin kênh/tiêu đề
  const SKIP_KEYS = new Set([
    'thumbnail',
    'thumbnails',
    'thumbnailOverlays',
    'trackingParams',
    'loggingDirectives',
    'menu',
    'badges',
    'watchEndpoint',
    'accessibility',
    'richThumbnail',
    'channelThumbnailSupportedRenderers'
  ]);

  const EMPTY_PRUNED = Symbol('emptyPruned');
  const PROCESSED = Symbol('ttBlockerProcessed');

  function extractText(node) {
    if (!node) return '';
    if (typeof node === 'string') return node;
    if (typeof node.simpleText === 'string') return node.simpleText;
    if (typeof node.content === 'string') return node.content;
    if (Array.isArray(node.runs)) {
      let out = '';
      for (let i = 0; i < node.runs.length; i += 1) {
        const run = node.runs[i];
        if (run && typeof run.text === 'string') out += run.text;
      }
      return out;
    }
    return '';
  }

  function matchChannel(text) {
    if (!text || blockedChannels.length === 0) return false;
    const lower = norm(text);
    if (!lower) return false;
    for (let i = 0; i < blockedChannels.length; i += 1) {
      const b = blockedChannels[i];
      if (b.isId) {
        if (lower === b.raw || lower === '/channel/' + b.raw) return true;
      } else if (b.slashHandle) {
        if (lower === b.raw || lower === b.slashHandle || lower.includes(b.raw)) return true;
      } else if (lower.includes(b.raw)) {
        return true;
      }
    }
    return false;
  }

  function matchKeyword(text) {
    if (!text || blockedKeywords.length === 0) return false;
    const lower = norm(text);
    if (!lower) return false;
    for (let i = 0; i < blockedKeywords.length; i += 1) {
      if (lower.includes(blockedKeywords[i])) return true;
    }
    return false;
  }

  // Nhận diện mọi biến thể của Shorts (kệ ngang, thẻ đơn lẻ, nút sidebar)
  function isShortEntry(entry) {
    if (!entry || typeof entry !== 'object') return false;
    const target =
      entry.richItemRenderer && entry.richItemRenderer.content
        ? entry.richItemRenderer.content
        : entry;

    // 1. Renderer trực tiếp của Shorts (Home, Search, Subscriptions)
    if (
      target.shortsLockupViewModel ||
      target.reelItemRenderer ||
      target.reelShelfRenderer
    ) {
      return true;
    }

    // 2. Nút Shorts ở menu trái (/youtubei/v1/guide)
    const guide = target.guideEntryRenderer || target.pivotBarItemRenderer;
    if (guide) {
      const browseId = guide.navigationEndpoint?.browseEndpoint?.browseId;
      const iconType = guide.icon?.iconType;
      if (
        browseId === 'FEshorts' ||
        iconType === 'TAB_SHORTS' ||
        iconType === 'YOUTUBE_SHORTS_BRAND_24'
      ) {
        return true;
      }
    }

    // 3. tileRenderer / lockupViewModel mang endpoint Shorts
    const tile = target.tileRenderer;
    if (tile) {
      if (
        tile.onSelectCommand?.reelWatchEndpoint ||
        tile.contentType === 'TILE_CONTENT_TYPE_SHORTS' ||
        (typeof tile.style === 'string' && tile.style.includes('SHORTS'))
      ) {
        return true;
      }
    }

    const lockup = target.lockupViewModel;
    if (
      lockup?.rendererContext?.commandContext?.onTap?.innertubeCommand?.reelWatchEndpoint
    ) {
      return true;
    }

    // 4. Kệ Shorts (shelfRenderer / richSectionRenderer)
    const shelf =
      target.shelfRenderer || target.richSectionRenderer?.content?.richShelfRenderer;
    if (shelf) {
      const icon =
        shelf.headerRenderer?.shelfHeaderRenderer?.icon?.iconType ||
        shelf.icon?.iconType;
      if (icon === 'YOUTUBE_SHORTS_BRAND_24' || icon === 'TAB_SHORTS') {
        return true;
      }
      if (shelf.endpoint?.browseEndpoint?.browseId === 'FEshorts') {
        return true;
      }
    }

    if (target.richSectionRenderer?.content?.reelShelfRenderer) {
      return true;
    }

    return false;
  }

  // Duyệt 1 lượt duy nhất + dừng sớm ngay khi khớp kênh hoặc từ khóa
  function scanItemSignals(node, depth, isChannelCard) {
    if (!node || typeof node !== 'object' || depth > 8) {
      return false;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        if (scanItemSignals(node[i], depth + 1, false)) return true;
      }
      return false;
    }

    if (blockedChannels.length > 0) {
      if (typeof node.browseId === 'string' && node.browseId.startsWith('UC')) {
        if (matchChannel(node.browseId)) return true;
      }
      if (typeof node.canonicalBaseUrl === 'string' && node.canonicalBaseUrl) {
        if (matchChannel(node.canonicalBaseUrl)) return true;
      }
      if (node.longBylineText && matchChannel(extractText(node.longBylineText))) return true;
      if (node.shortBylineText && matchChannel(extractText(node.shortBylineText))) return true;
      if (node.ownerText && matchChannel(extractText(node.ownerText))) return true;

      if (node.lineItemRenderer && node.lineItemRenderer.text) {
        if (matchChannel(extractText(node.lineItemRenderer.text))) return true;
      }
      if (Array.isArray(node.metadataParts)) {
        for (let i = 0; i < node.metadataParts.length; i += 1) {
          const part = node.metadataParts[i];
          if (part && part.text && matchChannel(extractText(part.text))) return true;
        }
      }
      if (isChannelCard && node.title && matchChannel(extractText(node.title))) {
        return true;
      }
    }

    if (blockedKeywords.length > 0) {
      if (node.title && matchKeyword(extractText(node.title))) return true;
      if (node.headline && matchKeyword(extractText(node.headline))) return true;
      if (node.primaryText && matchKeyword(extractText(node.primaryText))) return true;
    }

    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (SKIP_KEYS.has(key)) continue;
      const val = node[key];
      if (val && typeof val === 'object') {
        if (scanItemSignals(val, depth + 1, false)) return true;
      }
    }
    return false;
  }

  function unwrapVideoItem(entry) {
    if (!entry || typeof entry !== 'object') {
      return null;
    }
    const target =
      entry.richItemRenderer && entry.richItemRenderer.content
        ? entry.richItemRenderer.content
        : entry;

    for (let i = 0; i < ITEM_KEYS.length; i += 1) {
      const key = ITEM_KEYS[i];
      const val = target[key];
      if (val && typeof val === 'object') {
        return { key, item: val };
      }
    }
    return null;
  }

  function isBlockedUnwrapped(unwrapped) {
    if (blockedChannels.length === 0 && blockedKeywords.length === 0) {
      return false;
    }
    const isChannelCard =
      unwrapped.key === 'channelRenderer' || unwrapped.key === 'compactChannelRenderer';
    return scanItemSignals(unwrapped.item, 0, isChannelCard);
  }

  function isBlockedItem(entry) {
    if (isShortEntry(entry)) return true;
    const unwrapped = unwrapVideoItem(entry);
    return unwrapped ? isBlockedUnwrapped(unwrapped) : false;
  }

  function isContainerEmpty(entry) {
    if (!entry || typeof entry !== 'object') return false;
    if (entry.shelfRenderer && entry.shelfRenderer.content) {
      const c = entry.shelfRenderer.content;
      if (
        (c.horizontalListRenderer && c.horizontalListRenderer[EMPTY_PRUNED]) ||
        (c.gridRenderer && c.gridRenderer[EMPTY_PRUNED])
      ) {
        return true;
      }
    }
    if (entry.reelShelfRenderer && entry.reelShelfRenderer[EMPTY_PRUNED]) return true;
    if (entry.richSectionRenderer && entry.richSectionRenderer.content) {
      const rc = entry.richSectionRenderer.content;
      if (
        (rc.richShelfRenderer && rc.richShelfRenderer[EMPTY_PRUNED]) ||
        (rc.reelShelfRenderer && rc.reelShelfRenderer[EMPTY_PRUNED])
      ) {
        return true;
      }
    }
    if (entry.itemSectionRenderer && entry.itemSectionRenderer[EMPTY_PRUNED]) {
      return true;
    }
    return false;
  }

  function blockDirectPlayback(data) {
    // 1. Chặn phát video thường (/youtubei/v1/player)
    const vd = data && data.videoDetails;
    if (vd && typeof vd === 'object') {
      if (
        matchChannel(vd.channelId) ||
        matchChannel(vd.author) ||
        matchKeyword(vd.title)
      ) {
        delete data.streamingData;
        data.playabilityStatus = {
          status: 'ERROR',
          reason: 'Nội dung này đã bị chặn bởi bộ lọc cá nhân.'
        };
        return true;
      }
    }

    // 2. Chặn luồng phát Shorts (/youtubei/v1/reel/reel_item_watch)
    if (data && data.overlay && data.overlay.reelPlayerOverlayRenderer) {
      delete data.playerResponse;
      return true;
    }

    return false;
  }

  function filterTree(node) {
    if (!node || typeof node !== 'object') {
      return node;
    }

    if (Array.isArray(node)) {
      let write = 0;
      for (let i = 0; i < node.length; i += 1) {
        const current = node[i];

        // Xóa ngay toàn bộ kệ Shorts / thẻ Shorts / nút Shorts
        if (isShortEntry(current)) {
          continue;
        }

        const unwrapped = unwrapVideoItem(current);
        if (unwrapped) {
          if (!isBlockedUnwrapped(unwrapped)) {
            node[write] = current;
            write += 1;
          }
          continue;
        }

        const filtered = filterTree(current);
        if (!isContainerEmpty(filtered)) {
          node[write] = filtered;
          write += 1;
        }
      }
      node.length = write;
      return node;
    }

    let emptiedByFilter = false;
    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (SKIP_KEYS.has(key)) continue;
      const prev = node[key];
      if (!prev || typeof prev !== 'object') continue;

      const wasNonEmptyArray = Array.isArray(prev) && prev.length > 0;
      const next = filterTree(prev);
      node[key] = next;

      if (
        wasNonEmptyArray &&
        Array.isArray(next) &&
        next.length === 0 &&
        (key === 'items' || key === 'contents')
      ) {
        emptiedByFilter = true;
      }
    }

    if (emptiedByFilter) {
      Object.defineProperty(node, EMPTY_PRUNED, { value: true, enumerable: false });
      if (
        Array.isArray(node.continuations) &&
        !node.sectionListRenderer &&
        !(node.contents && node.contents.sectionListRenderer) &&
        typeof node.estimatedResults !== 'string'
      ) {
        node.continuations = [];
      }
    }

    if (
      typeof node.estimatedResults === 'string' &&
      ((node.sectionListRenderer && node.sectionListRenderer[EMPTY_PRUNED]) ||
        (node.contents &&
          node.contents.sectionListRenderer &&
          node.contents.sectionListRenderer[EMPTY_PRUNED]))
    ) {
      node.estimatedResults = '0';
    }

    return node;
  }

  function processPayload(data) {
    if (!data || typeof data !== 'object' || data[PROCESSED]) {
      return data;
    }
    if (blockDirectPlayback(data)) {
      Object.defineProperty(data, PROCESSED, { value: true, enumerable: false });
      return data;
    }
    if (
      data.contents ||
      data.continuationContents ||
      data.onResponseReceivedActions ||
      data.onResponseReceivedEndpoints ||
      data.engagementPanels ||
      data.items
    ) {
      filterTree(data);
      Object.defineProperty(data, PROCESSED, { value: true, enumerable: false });
    }
    return data;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { filterTree, isBlockedItem, isShortEntry, processPayload };
  }

  if (typeof globalThis === 'undefined' || !globalThis.JSON) {
    return;
  }

  globalThis.__ttBlockerInstalled = true;

  const originalParse = globalThis.JSON.parse;
  globalThis.JSON.parse = function () {
    const parsed = originalParse.apply(this, arguments);
    try {
      return processPayload(parsed);
    } catch (_err) {
      return parsed;
    }
  };

  if (typeof Response !== 'undefined' && Response.prototype && Response.prototype.json) {
    const originalResponseJson = Response.prototype.json;
    Response.prototype.json = function () {
      return originalResponseJson.apply(this, arguments).then((data) => {
        try {
          return processPayload(data);
        } catch (_err) {
          return data;
        }
      });
    };
  }
})();