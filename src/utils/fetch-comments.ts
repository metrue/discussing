import type { Comment, ExternalDiscussion, FetchOptions } from '../types'

const DEFAULT_USER_AGENT = 'Mozilla/5.0 (compatible; DiscussingLibrary/1.0; +https://github.com/metrue/discussing)'
const TIMEOUT_MS = 10_000
const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (entity, hex, decimal, name) => {
    if (name) return NAMED_ENTITIES[name.toLowerCase()] ?? entity
    const codePoint = hex ? parseInt(hex, 16) : Number(decimal)
    return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity
  })
}

/** Hacker News sends comments as HTML; the components render plain text and link bare URLs. */
function hackerNewsText(html: string): string {
  return decodeHtmlEntities(
    html
      // Hacker News shortens long link text, so the href is the only complete URL.
      .replace(/<a\s[^<>]*href="([^"<>]*)"[^<>]*>[^<]*<\/a>/gi, '$1')
      .replace(/<p>/gi, '\n\n')
      .replace(/<[^<>]+>/g, '')
  )
}

/** Throws unless `raw` is a URL on `host`, so a caller-supplied URL never picks which server gets fetched. */
function threadUrl(raw: string, host: string): URL {
  const url = new URL(raw)
  if (url.hostname !== host && !url.hostname.endsWith(`.${host}`)) {
    throw new Error(`Not a ${host} URL: ${raw}`)
  }
  return url
}

async function fetchJson(url: string, { userAgent = DEFAULT_USER_AGENT, cacheTimeout }: FetchOptions) {
  const response = await fetch(url, {
    headers: { 'User-Agent': userAgent },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...(cacheTimeout && { next: { revalidate: cacheTimeout } }),
  } as RequestInit)
  if (!response.ok) throw new Error(`${response.status} ${response.statusText} from ${url}`)
  return response.json()
}

export async function fetchV2exComments(url: string, options: FetchOptions = {}): Promise<Comment[]> {
  const topicId = threadUrl(url, 'v2ex.com').pathname.match(/^\/t\/(\d+)/)?.[1]
  if (!topicId) throw new Error(`No V2EX topic in ${url}`)

  const replies = await fetchJson(`https://www.v2ex.com/api/replies/show.json?topic_id=${topicId}`, options)

  return replies.map((item: {id: number; member?: {username: string; avatar_mini?: string}; content: string; created: number}) => ({
    id: `v2ex-${item.id}`,
    author: item.member?.username || 'Anonymous',
    content: item.content,
    timestamp: new Date(item.created * 1000).toISOString(),
    platform: 'v2ex',
    avatar: item.member?.avatar_mini
  }))
}

export async function fetchRedditComments(url: string, options: FetchOptions = {}): Promise<Comment[]> {
  const path = threadUrl(url, 'reddit.com').pathname.match(/^\/(?:r\/[^/]+\/)?comments\/[a-z0-9]+(?:\/[^/]+)?/i)?.[0]
  if (!path) throw new Error(`No Reddit post in ${url}`)

  const data = await fetchJson(`https://www.reddit.com${path}.json`, options)

  const topLevel = data?.[1]?.data?.children
  if (!Array.isArray(topLevel)) throw new Error(`Unexpected Reddit response for ${url}`)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const parseRedditComments = (items: any[]): Comment[] => {
    return items
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((item: any) => item.kind === 't1')
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((item: any) => ({
        id: `reddit-${item.data.id}`,
        author: item.data.author,
        content: item.data.body,
        timestamp: new Date(item.data.created_utc * 1000).toISOString(),
        votes: item.data.score,
        platform: 'reddit',
        replies: item.data.replies?.data?.children
          ? parseRedditComments(item.data.replies.data.children)
          : []
      }))
  }

  return parseRedditComments(topLevel)
}

export async function fetchHackerNewsComments(url: string, options: FetchOptions = {}): Promise<Comment[]> {
  const itemId = threadUrl(url, 'news.ycombinator.com').searchParams.get('id')
  if (!itemId || !/^\d+$/.test(itemId)) throw new Error(`No Hacker News item in ${url}`)

  const story = await fetchJson(`https://hn.algolia.com/api/v1/items/${itemId}`, options)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const parseHNComments = (item: any): Comment[] => {
    const comments: Comment[] = []

    if (item.children) {
      for (const child of item.children) {
        if (child.text) {
          comments.push({
            id: `hn-${child.id}`,
            author: child.author || 'Anonymous',
            content: hackerNewsText(child.text),
            timestamp: child.created_at,
            votes: child.points ?? undefined,
            platform: 'hackernews',
            replies: parseHNComments(child)
          })
        }
      }
    }

    return comments
  }

  return parseHNComments(story)
}

/** Rejects when the thread cannot be loaded; an empty array means the thread has no comments. */
export async function fetchCommentsForPlatform(discussion: ExternalDiscussion, options: FetchOptions = {}): Promise<Comment[]> {
  switch (discussion.platform) {
    case 'v2ex':
      return fetchV2exComments(discussion.url, options)
    case 'reddit':
      return fetchRedditComments(discussion.url, options)
    case 'hackernews':
      return fetchHackerNewsComments(discussion.url, options)
    default:
      throw new Error(`Unsupported platform: ${discussion.platform}`)
  }
}

export async function fetchAllExternalComments(discussions: ExternalDiscussion[], options: FetchOptions = {}): Promise<Record<string, Comment[]>> {
  const commentsByPlatform: Record<string, Comment[]> = {}
  
  // Fetch comments for all platforms in parallel
  const results = await Promise.allSettled(
    discussions.map(async (discussion) => ({
      platform: discussion.platform,
      comments: await fetchCommentsForPlatform(discussion, options)
    }))
  )
  
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      commentsByPlatform[result.value.platform] = result.value.comments
    } else {
      console.error(`Failed to fetch comments for ${discussions[index].platform}:`, result.reason)
      commentsByPlatform[discussions[index].platform] = []
    }
  })
  
  return commentsByPlatform
}