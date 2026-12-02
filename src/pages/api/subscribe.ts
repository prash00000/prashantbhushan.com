import type { APIRoute } from 'astro';
import { SITE } from '../../config/site';

export const prerender = false;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const POST: APIRoute = async ({ request }) => {
  let email = '';

  try {
    const contentType = request.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const body = (await request.json()) as { email?: unknown };
      email = typeof body?.email === 'string' ? body.email.trim() : '';
    } else {
      const formData = await request.formData();
      const raw = formData.get('email');
      email = typeof raw === 'string' ? raw.trim() : '';
    }
  } catch {
    return Response.json({ ok: false, error: 'Invalid request payload.' }, { status: 400 });
  }

  if (!EMAIL_RE.test(email)) {
    return Response.json({ ok: false, error: 'Enter a valid email address.' }, { status: 400 });
  }

  const substackBase = (SITE.newsletter.substackUrl || '').replace(/\/+$/, '');
  if (!substackBase) {
    return Response.json(
      { ok: false, error: 'Substack URL is not configured.' },
      { status: 500 },
    );
  }

  const subscribeUrl = `${substackBase}/subscribe?email=${encodeURIComponent(email)}`;

  try {
    const upstream = await fetch(`${substackBase}/api/v1/free`, {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Origin: substackBase,
        Referer: `${substackBase}/embed`,
        'User-Agent': 'Mozilla/5.0',
      },
      body: JSON.stringify({
        email,
        first_url: SITE.siteUrl,
        current_url: SITE.siteUrl,
        source: 'embed',
      }),
    });

    const rawText = await upstream.text();
    let data: Record<string, unknown> = {};
    try {
      data = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      data = {};
    }

    if (upstream.ok && !data.errors) {
      return Response.json({
        ok: true,
        message: 'Check your inbox to confirm your Substack subscription.',
      });
    }

    return Response.json({
      ok: false,
      requiresRedirect: true,
      subscribeUrl,
      message: 'Complete your subscription on Substack.',
    });
  } catch {
    return Response.json({
      ok: false,
      requiresRedirect: true,
      subscribeUrl,
      message: 'Complete your subscription on Substack.',
    });
  }
};
