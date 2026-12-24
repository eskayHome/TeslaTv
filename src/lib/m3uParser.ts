import { Channel } from '../types/iptv';

function extractAttr(line: string, attr: string): string {
  const key = `${attr}="`;
  const idx = line.indexOf(key);
  if (idx === -1) {
    // Fallback for single-quoted attributes
    const singleKey = `${attr}='`;
    const sIdx = line.indexOf(singleKey);
    if (sIdx === -1) return '';
    const start = sIdx + singleKey.length;
    const end = line.indexOf("'", start);
    return end === -1 ? '' : line.slice(start, end).trim();
  }
  const start = idx + key.length;
  const end = line.indexOf('"', start);
  return end === -1 ? '' : line.slice(start, end).trim();
}

function hashQuick(input: string, index: number): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${(h >>> 0).toString(36)}_${index}`;
}

export interface ParsedPlaylistResult {
  channels: Channel[];
  groups: string[];
  skipped: number;
}

/**
 * High-speed non-regex-heavy M3U/M3U8 parser designed for large IPTV playlists
 * on low-power CPUs like the Tesla Intel Atom MCU2.
 */
export function parseM3uPlaylist(
  rawText: string,
  sourceId: string,
  onProgress?: (count: number) => void
): ParsedPlaylistResult {
  const channels: Channel[] = [];
  const groupSet = new Set<string>();
  let skipped = 0;

  let currentName = '';
  let currentGroup = 'General';
  let currentLogo = '';
  let currentTvgId = '';
  let currentNum = 0;
  let hasExtInf = false;

  const len = rawText.length;
  let pos = 0;
  let lineCount = 0;

  while (pos < len) {
    let nextNewline = rawText.indexOf('\n', pos);
    if (nextNewline === -1) nextNewline = len;
    let line = rawText.slice(pos, nextNewline);
    pos = nextNewline + 1;

    if (line.endsWith('\r')) {
      line = line.slice(0, -1);
    }
    const trimmed = line.trim();
    if (!trimmed) continue;

    lineCount++;
    if (onProgress && lineCount % 4000 === 0) {
      onProgress(channels.length);
    }

    if (trimmed.charCodeAt(0) === 35 /* '#' */) {
      if (trimmed.startsWith('#EXTINF:')) {
        hasExtInf = true;
        currentGroup = extractAttr(trimmed, 'group-title') || 'General';
        currentLogo = extractAttr(trimmed, 'tvg-logo');
        currentTvgId = extractAttr(trimmed, 'tvg-id');
        const chnoRaw = extractAttr(trimmed, 'tvg-chno');
        currentNum = chnoRaw ? parseInt(chnoRaw, 10) || 0 : 0;

        // Extract display name after the last comma outside quotes
        let inQuotes = false;
        let lastComma = -1;
        for (let i = 0; i < trimmed.length; i++) {
          const ch = trimmed.charCodeAt(i);
          if (ch === 34) inQuotes = !inQuotes;
          else if (ch === 44 && !inQuotes) lastComma = i;
        }
        const commaName = lastComma !== -1 ? trimmed.slice(lastComma + 1).trim() : '';
        currentName = commaName || extractAttr(trimmed, 'tvg-name') || 'Untitled Channel';
      } else if (trimmed.startsWith('#EXTGRP:')) {
        const grp = trimmed.slice(8).trim();
        if (grp) currentGroup = grp;
      }
      continue;
    }

    // Stream URL line
    if (/^https?:\/\//i.test(trimmed)) {
      const lowerUrl = trimmed.toLowerCase();
      const isHls = lowerUrl.includes('.m3u8');
      const isTs = /\.ts(\?|$)/i.test(lowerUrl);
      const nextIndex = channels.length + 1;
      const name = hasExtInf && currentName ? currentName : `Channel ${nextIndex}`;
      const group = (hasExtInf ? currentGroup : 'General') || 'General';

      groupSet.add(group);
      channels.push({
        id: `${sourceId}:${hashQuick(trimmed, nextIndex)}`,
        sourceId,
        num: currentNum > 0 ? currentNum : nextIndex,
        name,
        group,
        logo: currentLogo && /^https?:\/\//i.test(currentLogo) ? currentLogo : undefined,
        url: trimmed,
        tvgId: currentTvgId || undefined,
        isHls,
        isTs,
      });
    } else {
      skipped++;
    }

    // Reset metadata for next entry
    hasExtInf = false;
    currentName = '';
    currentGroup = 'General';
    currentLogo = '';
    currentTvgId = '';
    currentNum = 0;
  }

  return {
    channels,
    groups: Array.from(groupSet).sort((a, b) => a.localeCompare(b)),
    skipped,
  };
}

/**
 * Reliable, CORS-enabled public HLS test streams strictly loaded on explicit
 * user request to benchmark Tesla browser video playback before uploading a playlist.
 */
export function buildPublicTestStreams(sourceId: string): Channel[] {
  const entries: Array<{ name: string; group: string; url: string }> = [
    {
      name: 'Mux Adaptive Test (Big Buck Bunny)',
      group: 'Benchmark Streams',
      url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
    },
    {
      name: 'Apple BipBop Advanced (16:9)',
      group: 'Benchmark Streams',
      url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8',
    },
    {
      name: 'Apple BipBop Legacy (4:3)',
      group: 'Benchmark Streams',
      url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_4x3/bipbop_4x3_variant.m3u8',
    },
    {
      name: 'Unified Streaming Tears of Steel',
      group: 'Cinema Test',
      url: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8',
    },
  ];

  return entries.map((entry, idx) => ({
    id: `${sourceId}:test_${idx + 1}`,
    sourceId,
    num: idx + 1,
    name: entry.name,
    group: entry.group,
    url: entry.url,
    isHls: true,
    isTs: false,
  }));
}
