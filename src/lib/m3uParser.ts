import { Channel, SeriesItem } from '../types/iptv';

function extractAttr(line: string, attr: string): string {
  const key = `${attr}="`;
  const idx = line.indexOf(key);
  if (idx === -1) {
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

function getContainerExt(url: string): string | undefined {
  const match = url.match(/\.([a-z0-9]{2,4})(\?|$)/i);
  return match ? match[1].toLowerCase() : undefined;
}

function classifyM3uEntry(name: string, group: string, url: string): {
  kind: 'live' | 'movie' | 'series';
  season?: number;
  episodeNum?: number;
  seriesName?: string;
} {
  const lowerUrl = url.toLowerCase();
  const lowerGroup = group.toLowerCase();

  // Check explicit series URL path or S01E02 title pattern
  const seMatch = name.match(/^(.*?)\s*[\[\(\-–—]?\s*S(\d{1,2})\s*E(\d{1,3})\b/i);
  if (lowerUrl.includes('/series/') || seMatch) {
    return {
      kind: 'series',
      season: seMatch ? parseInt(seMatch[2], 10) : 1,
      episodeNum: seMatch ? parseInt(seMatch[3], 10) : undefined,
      seriesName: seMatch && seMatch[1].trim().length > 1 ? seMatch[1].replace(/[-–—:]\s*$/, '').trim() : undefined,
    };
  }

  // Check explicit movie URL path or VOD container extensions
  const isVodExt = /\.(mp4|mkv|avi|mov|wmv|m4v)(\?|$)/i.test(lowerUrl);
  const isMovieUrl = lowerUrl.includes('/movie/') || lowerUrl.includes('/vod/');
  const isMovieGroup = /\b(vod|movies?|films?|cinema)\b/i.test(lowerGroup);
  const isSeriesGroup = /\b(series|tv\s*shows?|shows|seasons?|episodes?)\b/i.test(lowerGroup);

  if (isSeriesGroup && isVodExt) {
    return { kind: 'series', season: 1 };
  }
  if (isMovieUrl || (isVodExt && !isSeriesGroup) || (isMovieGroup && !lowerUrl.includes('/live/'))) {
    return { kind: 'movie' };
  }

  return { kind: 'live' };
}

export interface ParsedPlaylistResult {
  channels: Channel[];
  movies: Channel[];
  series: SeriesItem[];
  groups: string[];
  skipped: number;
}

/**
 * High-speed M3U/M3U8 parser that automatically splits Live TV, Movies (VOD),
 * and TV Series entries without blocking the Tesla Intel Atom main thread.
 */
export function parseM3uPlaylist(
  rawText: string,
  sourceId: string,
  onProgress?: (count: number) => void
): ParsedPlaylistResult {
  const channels: Channel[] = [];
  const movies: Channel[] = [];
  const seriesMap = new Map<string, SeriesItem>();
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
      onProgress(channels.length + movies.length);
    }

    if (trimmed.charCodeAt(0) === 35 /* '#' */) {
      if (trimmed.startsWith('#EXTINF:')) {
        hasExtInf = true;
        currentGroup = extractAttr(trimmed, 'group-title') || 'General';
        currentLogo = extractAttr(trimmed, 'tvg-logo');
        currentTvgId = extractAttr(trimmed, 'tvg-id');
        const chnoRaw = extractAttr(trimmed, 'tvg-chno');
        currentNum = chnoRaw ? parseInt(chnoRaw, 10) || 0 : 0;

        let inQuotes = false;
        let lastComma = -1;
        for (let i = 0; i < trimmed.length; i++) {
          const ch = trimmed.charCodeAt(i);
          if (ch === 34) inQuotes = !inQuotes;
          else if (ch === 44 && !inQuotes) lastComma = i;
        }
        const commaName = lastComma !== -1 ? trimmed.slice(lastComma + 1).trim() : '';
        currentName = commaName || extractAttr(trimmed, 'tvg-name') || 'Untitled';
      } else if (trimmed.startsWith('#EXTGRP:')) {
        const grp = trimmed.slice(8).trim();
        if (grp) currentGroup = grp;
      }
      continue;
    }

    if (/^https?:\/\//i.test(trimmed)) {
      const lowerUrl = trimmed.toLowerCase();
      const isHls = lowerUrl.includes('.m3u8');
      const isTs = /\.ts(\?|$)/i.test(lowerUrl);
      const totalIdx = channels.length + movies.length + 1;
      const name = hasExtInf && currentName ? currentName : `Channel ${totalIdx}`;
      const group = (hasExtInf ? currentGroup : 'General') || 'General';
      const logo = currentLogo && /^https?:\/\//i.test(currentLogo) ? currentLogo : undefined;
      const ext = getContainerExt(trimmed);
      const classified = classifyM3uEntry(name, group, trimmed);

      if (classified.kind === 'movie') {
        movies.push({
          id: `${sourceId}:mv_${hashQuick(trimmed, movies.length + 1)}`,
          sourceId,
          num: movies.length + 1,
          name,
          group,
          logo,
          url: trimmed,
          tvgId: currentTvgId || undefined,
          isHls,
          isTs,
          kind: 'movie',
          containerExt: ext,
        });
      } else if (classified.kind === 'series') {
        const showName = classified.seriesName || group || name;
        const seriesKey = `${showName.toLowerCase()}__${group.toLowerCase()}`;
        let item = seriesMap.get(seriesKey);
        if (!item) {
          const sid = `${sourceId}:sr_${hashQuick(seriesKey, seriesMap.size + 1)}`;
          item = {
            id: sid,
            sourceId,
            seriesId: sid,
            name: showName,
            group,
            cover: logo,
            episodes: [],
          };
          seriesMap.set(seriesKey, item);
        }
        item.episodes!.push({
          id: `${sourceId}:ep_${hashQuick(trimmed, item.episodes!.length + 1)}`,
          sourceId,
          num: classified.episodeNum || item.episodes!.length + 1,
          name,
          group,
          logo: logo || item.cover,
          url: trimmed,
          isHls,
          isTs,
          kind: 'series',
          containerExt: ext,
          seriesId: item.seriesId,
          season: classified.season || 1,
          episodeNum: classified.episodeNum || item.episodes!.length + 1,
        });
      } else {
        groupSet.add(group);
        channels.push({
          id: `${sourceId}:${hashQuick(trimmed, channels.length + 1)}`,
          sourceId,
          num: currentNum > 0 ? currentNum : channels.length + 1,
          name,
          group,
          logo,
          url: trimmed,
          tvgId: currentTvgId || undefined,
          isHls,
          isTs,
          kind: 'live',
          containerExt: ext,
        });
      }
    } else {
      skipped++;
    }

    hasExtInf = false;
    currentName = '';
    currentGroup = 'General';
    currentLogo = '';
    currentTvgId = '';
    currentNum = 0;
  }

  return {
    channels,
    movies,
    series: Array.from(seriesMap.values()),
    groups: Array.from(groupSet).sort((a, b) => a.localeCompare(b)),
    skipped,
  };
}

/**
 * Reliable, CORS-enabled public HLS test streams strictly loaded on explicit
 * user request to benchmark Tesla browser video playback before uploading a playlist.
 */
export function buildPublicTestStreams(sourceId: string): {
  channels: Channel[];
  movies: Channel[];
} {
  const liveEntries: Array<{ name: string; group: string; url: string }> = [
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
  ];

  const vodEntries: Array<{ name: string; group: string; url: string; year: string }> = [
    {
      name: 'Tears of Steel (Open Movie)',
      group: 'Sci-Fi Benchmark',
      year: '2012',
      url: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8',
    },
    {
      name: 'Sintel (Blender Open Movie)',
      group: 'Animation Benchmark',
      year: '2010',
      url: 'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8',
    },
  ];

  return {
    channels: liveEntries.map((entry, idx) => ({
      id: `${sourceId}:test_${idx + 1}`,
      sourceId,
      num: idx + 1,
      name: entry.name,
      group: entry.group,
      url: entry.url,
      isHls: true,
      isTs: false,
      kind: 'live',
    })),
    movies: vodEntries.map((entry, idx) => ({
      id: `${sourceId}:vod_test_${idx + 1}`,
      sourceId,
      num: idx + 1,
      name: entry.name,
      group: entry.group,
      year: entry.year,
      url: entry.url,
      isHls: true,
      isTs: false,
      kind: 'movie',
    })),
  };
}
