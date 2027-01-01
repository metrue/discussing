import { fetchCommentsForPlatform } from '../utils/fetch-comments'
import type { ExternalDiscussion } from '../types'

/**
 * Creates a Next.js App Router route handler that fetches a thread's comments
 * on the server, for the client-side `Discussion` component.
 *
 * Usage in your app/api/external-comments/route.ts:
 * ```ts
 * export { GET } from 'discussing/api'
 * ```
 *
 * Or with custom configuration:
 * ```ts
 * import { createCommentHandler } from 'discussing/api'
 * export const GET = createCommentHandler({
 *   cacheControl: 'public, s-maxage=600'
 * })
 * ```
 */
export function createCommentHandler(options: {
  cacheControl?: string
  allowedPlatforms?: ExternalDiscussion['platform'][]
} = {}) {
  const {
    cacheControl = 'public, s-maxage=300, stale-while-revalidate=86400',
    allowedPlatforms = ['v2ex', 'reddit', 'hackernews']
  } = options

  return async function handler(request: Request): Promise<Response> {
    const { searchParams } = new URL(request.url)
    const platform = searchParams.get('platform') as ExternalDiscussion['platform']
    const url = searchParams.get('url')

    if (!platform || !url) {
      return Response.json(
        { error: 'Platform and URL parameters are required' },
        { status: 400 }
      )
    }

    if (!allowedPlatforms.includes(platform)) {
      return Response.json(
        { error: `Unsupported platform: ${platform}` },
        { status: 400 }
      )
    }

    try {
      const comments = await fetchCommentsForPlatform({ platform, url })

      return Response.json({ comments }, {
        headers: {
          'Cache-Control': cacheControl,
        },
      })
    } catch (error) {
      console.error('Error in external-comments API:', error)
      return Response.json(
        { error: 'Failed to fetch comments' },
        { status: 502 }
      )
    }
  }
}

export const GET = createCommentHandler()
