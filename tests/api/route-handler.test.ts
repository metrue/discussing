import { GET, createCommentHandler } from '../../src/api/route-handler'

const mockFetch = fetch as jest.MockedFunction<typeof fetch>

function request(params: Record<string, string>) {
  return new Request(`https://blog.example/api/external-comments?${new URLSearchParams(params)}`)
}

describe('comment route handler', () => {
  it('returns the comments with a cache header', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => [{ id: 1, content: 'hello', created: 1234567890 }]
    } as Response)

    const response = await GET(request({ platform: 'v2ex', url: 'https://v2ex.com/t/12345' }))

    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toContain('s-maxage=300')
    expect((await response.json()).comments).toHaveLength(1)
  })

  it('answers 400 without a platform or URL, and for a platform that is not allowed', async () => {
    expect((await GET(request({ platform: 'v2ex' }))).status).toBe(400)

    const redditOnly = createCommentHandler({ allowedPlatforms: ['reddit'] })
    expect((await redditOnly(request({ platform: 'v2ex', url: 'https://v2ex.com/t/12345' }))).status).toBe(400)
  })

  it('answers 502 without fetching when the URL is not on the platform', async () => {
    const response = await GET(request({ platform: 'reddit', url: 'http://169.254.169.254/latest/meta-data' }))

    expect(response.status).toBe(502)
    expect(response.headers.get('Cache-Control')).toBeNull()
    expect(mockFetch).not.toHaveBeenCalled()
  })
})
