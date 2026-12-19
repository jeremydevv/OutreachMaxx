// Called after the desktop session, origin, request size and rate limits are checked.
// Construct a fresh body for Google. Never forward incoming headers or provider errors.
export async function gmailExchange(body, env) {
  const reply = (data, status) =>
    Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
  const reject = (status) => reply({ error: 'Gmail authorization unavailable.' }, status)
  const id = env.GMAIL_DESKTOP_ID
  if (!id || !env.GMAIL_DESKTOP_SECRET) return reject(503)
  if (body.client_id !== id || body.client_secret !== undefined) return reject(400)
  const params = new URLSearchParams({ client_id: id, client_secret: env.GMAIL_DESKTOP_SECRET })
  const token = (v) => typeof v === 'string' && /^[!-~]{1,3072}$/.test(v)
  if (body.grant_type === 'authorization_code') {
    const port =
      typeof body.redirect_uri === 'string' &&
      /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/callback$/.exec(body.redirect_uri)?.[1]
    if (
      !port ||
      Number(port) > 65535 ||
      !token(body.code) ||
      typeof body.code_verifier !== 'string' ||
      !/^[A-Za-z0-9_-]{64}$/.test(body.code_verifier)
    )
      return reject(400)
    for (const k of ['code', 'redirect_uri', 'code_verifier']) params.set(k, body[k])
  } else if (body.grant_type === 'refresh_token' && token(body.refresh_token)) {
    params.set('refresh_token', body.refresh_token)
  } else return reject(400)
  params.set('grant_type', body.grant_type)
  try {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      redirect: 'manual',
      body: params,
      signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    })
    if (!response.ok) return reject(400)
    const { access_token, refresh_token, expires_in } = await response.json()
    if (
      !token(access_token) ||
      (refresh_token !== undefined && !token(refresh_token)) ||
      !Number.isSafeInteger(expires_in) ||
      expires_in <= 0
    )
      return reject(502)
    return reply({ access_token, refresh_token, expires_in }, 200)
  } catch {
    return reject(502)
  }
}
