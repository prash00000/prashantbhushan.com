import person from './person.json';

export interface SocialLink {
  name: 'GitHub' | 'X' | 'LinkedIn' | 'YouTubeMusic' | 'Substack' | 'Instagram' | 'Email';
  href: string;
  label: string;
}

export interface RolePillar {
  label: string;
  href: string;
  summary: string;
  key: 'law' | 'vibecoding' | 'creator' | 'essay';
}

export interface PracticeArea {
  title: string;
  tag: string;
  summary: string;
  deliverables: string[];
}

export interface EngagementModel {
  title: string;
  cadence: string;
  description: string;
}

export interface PlaylistItem {
  title: string;
  curator: string;
  platform: 'YouTube Music' | 'Spotify';
  mood?: string;
  trackCount: number;
  description: string;
  url: string;
  spotifyUrl?: string;
  sampleTracks: string[];
}

export interface FeedConfig {
  substackHandle: string;
  substackProfileId: string;
  substackFeedUrl: string;
  xHandle: string;
}

export interface CurationConfig {
  featuredArticleSlugs: string[];
  substackDefaultCategory: ArticleCategory;
}

export const CATEGORIES = {
  law: { label: 'Law & Litigation', short: 'Law' },
  vibecoding: { label: 'Vibe Coding', short: 'Code' },
  creator: { label: 'Notes & Media', short: 'Media' },
  essay: { label: 'Essays', short: 'Essay' },
} as const;

export type ArticleCategory = keyof typeof CATEGORIES;

/**
 * Centralized site configuration backed by src/config/person.json.
 * Run `npm run setup` to personalize every field for any creator in one command.
 */
export const SITE = {
  ...person,
  phone: (person as { phone?: string }).phone || '',
  avatarSrc: (person.avatarSrc || null) as string | null,
  feeds: person.feeds as FeedConfig,
  curation: ((person as { curation?: CurationConfig }).curation || {
    featuredArticleSlugs: [],
    substackDefaultCategory: 'essay',
  }) as CurationConfig,
  roles: person.roles as RolePillar[],
  socials: person.socials as SocialLink[],
  playlists: person.playlists as PlaylistItem[],
  practice: {
    ...person.practice,
    areas: person.practice.areas as PracticeArea[],
    engagements: person.practice.engagements as EngagementModel[],
  },
};
