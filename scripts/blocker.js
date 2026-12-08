(function () {
  if (typeof globalThis !== 'undefined' && globalThis.__ttBlockerInstalled) {
    return;
  }

  const BLOCKLIST = /*__BLOCKLIST_START__*/{ channels: [], keywords: [] }/*__BLOCKLIST_END__*/;

  // Từ đơn có độ dài từ mức này trở xuống sẽ tự động áp dụng ranh giới từ (\b)
  const SHORT_WORD_MAX_LEN = 4;

  const NON_ASCII = /[^\x00-\x7F]/;
  const COMBINING_MARKS = /[\u0300-\u036f]/;
  const CHANNEL_ID_RE = /^uc[a-z0-9_-]{20,}$/;
  const REGEX_ESCAPE_RE = /[.*+?^${}()|[\]\\]/g;
  const WORD_START_RE = /^[a-z0-9]/;
  const WORD_END_RE = /[a-z0-9]$/;

  // Bảng ánh xạ bỏ dấu tiếng Việt (68 ký tự), khởi tạo 1 lần duy nhất
  const VI_MAP = Object.create(null);
  const VI_GROUPS = [
    ['a', 'àáảãạăằắẳẵặâầấẩẫậ'],
    ['e', 'èéẻẽẹêềếểễệ'],
    ['i', 'ìíỉĩị'],
    ['o', 'òóỏõọôồốổỗộơờớởỡợ'],
    ['u', 'ùúủũụưừứửữự'],
    ['y', 'ỳýỷỹỵ'],
    ['d', 'đð']
  ];
  for (let g = 0; g < VI_GROUPS.length; g += 1) {
    const base = VI_GROUPS[g][0];
    const chars = VI_GROUPS[g][1];
    for (let c = 0; c < chars.length; c += 1) {
      VI_MAP[chars[c]] = base;
    }
  }

  // Chuẩn hóa chữ thường + bỏ dấu tiếng Việt tốc độ cao
  function foldVi(str) {
    let s = String(str).trim().toLowerCase();
    if (!s || !NON_ASCII.test(s)) return s;
    if (COMBINING_MARKS.test(s)) s = s.normalize('NFC');

    let out = '';
    let last = 0;
    for (let i = 0; i < s.length; i += 1) {
      if (s.charCodeAt(i) > 127) {
        const mapped = VI_MAP[s[i]];
        if (mapped !== undefined) {
          if (i > last) out += s.slice(last, i);
          out += mapped;
          last = i + 1;
        }
      }
    }
    if (last === 0) return s;
    return last < s.length ? out + s.slice(last) : out;
  }

  const escapeRegex = (str) => str.replace(REGEX_ESCAPE_RE, '\\$&');

  // Biên dịch 1 RegExp duy nhất, tự động gắn \b thông minh cho từ khóa ngắn
  function compileMatchRegex(termSet, shortMaxLen) {
    if (termSet.size === 0) return null;

    const both = [];
    const left = [];
    const right = [];
    const plain = [];

    termSet.forEach((term) => {
      const escaped = escapeRegex(term);
      const isShortSingleWord = term.length <= shortMaxLen && !term.includes(' ');
      if (!isShortSingleWord) {
        plain.push(escaped);
        return;
      }

      const hasStart = WORD_START_RE.test(term);
      const hasEnd = WORD_END_RE.test(term);
      if (hasStart && hasEnd) {
        both.push(escaped);
      } else if (hasStart) {
        left.push(escaped);
      } else if (hasEnd) {
        right.push(escaped);
      } else {
        plain.push(escaped);
      }
    });

    const parts = [];
    if (both.length > 0) parts.push('\\b(?:' + both.join('|') + ')\\b');
    if (left.length > 0) parts.push('\\b(?:' + left.join('|') + ')');
    if (right.length > 0) parts.push('(?:' + right.join('|') + ')\\b');
    if (plain.length > 0) parts.push('(?:' + plain.join('|') + ')');

    return parts.length > 0 ? new RegExp(parts.join('|')) : null;
  }

  // Tách riêng Channel ID (O(1)) và tên kênh/handle đã bỏ dấu (lọc trùng)
  const blockedChannelIds = new Set();
  const channelTermSet = new Set();

  const rawChannels = BLOCKLIST.channels || [];
  for (let i = 0; i < rawChannels.length; i += 1) {
    const cleaned = foldVi(rawChannels[i]);
    if (!cleaned) continue;
    if (CHANNEL_ID_RE.test(cleaned)) {
      blockedChannelIds.add(cleaned);
    } else if (cleaned.startsWith('/channel/')) {
      const extracted = cleaned.slice(9);
      if (CHANNEL_ID_RE.test(extracted)) blockedChannelIds.add(extracted);
    } else {
      channelTermSet.add(cleaned);
    }
  }

  const keywordTermSet = new Set();
  const rawKeywords = BLOCKLIST.keywords || [];
  for (let i = 0; i < rawKeywords.length; i += 1) {
    const cleaned = foldVi(rawKeywords[i]);
    if (cleaned) keywordTermSet.add(cleaned);
  }

  const channelTextRegex = compileMatchRegex(channelTermSet, SHORT_WORD_MAX_LEN);
  const keywordRegex = compileMatchRegex(keywordTermSet, SHORT_WORD_MAX_LEN);

  const hasChannelFilters = blockedChannelIds.size > 0 || channelTextRegex !== null;
  const hasKeywordFilters = keywordRegex !== null;
  const hasAnyFilter = hasChannelFilters || hasKeywordFilters;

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

  const SKIP_KEYS = new Set([
    'responseContext',
    'frameworkUpdates',
    'topbar',
    'serviceTrackingParams',
    'clickTrackingParams',
    'trackingParams',
    'loggingDirectives',
    'commandMetadata',
    'webCommandMetadata',
    'thumbnail',
    'thumbnails',
    'thumbnailOverlays',
    'richThumbnail',
    'menu',
    'badges',
    'watchEndpoint',
    'accessibility',
    'channelThumbnailSupportedRenderers',
    'lengthText',
    'viewCountText',
    'shortViewCountText',
    'publishedTimeText',
    'sources',
    'icon',
    'colorPalette',
    'playbackTracking',
    'captions',
    'storyboards',
    'microformat',
    'attestation'
  ]);

  const emptyPruned = new WeakSet();
  const processed = new WeakSet();

  function extractText(node) {
    if (!node) return '';
    if (typeof node === 'string') return node;
    if (typeof node.simpleText === 'string') return node.simpleText;
    if (typeof node.content === 'string') return node.content;
    const runs = node.runs;
    if (Array.isArray(runs)) {
      const len = runs.length;
      if (len === 1) {
        const first = runs[0];
        return first && typeof first.text === 'string' ? first.text : '';
      }
      let out = '';
      for (let i = 0; i < len; i += 1) {
        const run = runs[i];
        if (run && typeof run.text === 'string') out += run.text;
      }
      return out;
    }
    return '';
  }

  function matchChannelId(id) {
    if (!id || blockedChannelIds.size === 0) return false;
    return blockedChannelIds.has(String(id).trim().toLowerCase());
  }

  function matchCanonicalUrl(url) {
    if (!url || !hasChannelFilters) return false;
    const folded = foldVi(url);
    if (!folded) return false;
    if (folded.startsWith('/channel/')) {
      return blockedChannelIds.size > 0 && blockedChannelIds.has(folded.slice(9));
    }
    return channelTextRegex !== null && channelTextRegex.test(folded);
  }

  function matchChannelText(text) {
    if (!text || channelTextRegex === null) return false;
    const folded = foldVi(text);
    return folded ? channelTextRegex.test(folded) : false;
  }

  function matchKeyword(text) {
    if (!text || keywordRegex === null) return false;
    const folded = foldVi(text);
    return folded ? keywordRegex.test(folded) : false;
  }

  function isShortEntry(entry) {
    if (!entry || typeof entry !== 'object') return false;
    const target =
      entry.richItemRenderer && entry.richItemRenderer.content
        ? entry.richItemRenderer.content
        : entry;

    if (
      target.shortsLockupViewModel ||
      target.reelItemRenderer ||
      target.reelShelfRenderer
    ) {
      return true;
    }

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

    if (hasChannelFilters) {
      if (typeof node.browseId === 'string' && node.browseId.startsWith('UC')) {
        if (matchChannelId(node.browseId)) return true;
      }
      if (typeof node.canonicalBaseUrl === 'string' && node.canonicalBaseUrl) {
        if (matchCanonicalUrl(node.canonicalBaseUrl)) return true;
      }
      if (channelTextRegex !== null) {
        if (node.longBylineText && matchChannelText(extractText(node.longBylineText))) return true;
        if (node.shortBylineText && matchChannelText(extractText(node.shortBylineText))) return true;
        if (node.ownerText && matchChannelText(extractText(node.ownerText))) return true;
        if (node.lineItemRenderer && node.lineItemRenderer.text) {
          if (matchChannelText(extractText(node.lineItemRenderer.text))) return true;
        }
        if (Array.isArray(node.metadataParts)) {
          for (let i = 0; i < node.metadataParts.length; i += 1) {
            const part = node.metadataParts[i];
            if (part && part.text && matchChannelText(extractText(part.text))) return true;
          }
        }
      }
    }

    // Bỏ dấu title đúng 1 lần duy nhất cho cả kiểm tra kênh lẫn từ khóa
    if (node.title) {
      const rawTitle = extractText(node.title);
      if (rawTitle) {
        const foldedTitle = foldVi(rawTitle);
        if (foldedTitle) {
          if (isChannelCard && channelTextRegex !== null && channelTextRegex.test(foldedTitle)) {
            return true;
          }
          if (keywordRegex !== null && keywordRegex.test(foldedTitle)) {
            return true;
          }
        }
      }
    }

    if (hasKeywordFilters) {
      if (node.headline && matchKeyword(extractText(node.headline))) return true;
      if (node.primaryText && matchKeyword(extractText(node.primaryText))) return true;
    }

    for (const key in node) {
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
    if (!hasAnyFilter) return false;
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
        (c.horizontalListRenderer && emptyPruned.has(c.horizontalListRenderer)) ||
        (c.gridRenderer && emptyPruned.has(c.gridRenderer))
      ) {
        return true;
      }
    }
    if (entry.reelShelfRenderer && emptyPruned.has(entry.reelShelfRenderer)) return true;
    if (entry.richSectionRenderer && entry.richSectionRenderer.content) {
      const rc = entry.richSectionRenderer.content;
      if (
        (rc.richShelfRenderer && emptyPruned.has(rc.richShelfRenderer)) ||
        (rc.reelShelfRenderer && emptyPruned.has(rc.reelShelfRenderer))
      ) {
        return true;
      }
    }
    if (entry.itemSectionRenderer && emptyPruned.has(entry.itemSectionRenderer)) {
      return true;
    }
    return false;
  }

  function blockDirectPlayback(data) {
    const vd = data && data.videoDetails;
    if (vd && typeof vd === 'object') {
      if (
        matchChannelId(vd.channelId) ||
        matchChannelText(vd.author) ||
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
    for (const key in node) {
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
      emptyPruned.add(node);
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
      ((node.sectionListRenderer && emptyPruned.has(node.sectionListRenderer)) ||
        (node.contents &&
          node.contents.sectionListRenderer &&
          emptyPruned.has(node.contents.sectionListRenderer)))
    ) {
      node.estimatedResults = '0';
    }

    return node;
  }

  function processPayload(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data) || processed.has(data)) {
      return data;
    }
    if (blockDirectPlayback(data)) {
      processed.add(data);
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
      processed.add(data);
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
  globalThis.JSON.parse = function (text) {
    const parsed = originalParse.apply(this, arguments);
    if (typeof text === 'string' && text.length < 64) {
      return parsed;
    }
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