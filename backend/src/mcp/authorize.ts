/**
 * `/authorize`: the consent page Claude sends the owner to when connecting the
 * MCP server. Cloudflare Access protects this path, and the Worker checks the
 * Access JWT again before showing or accepting the form, so only the owner can
 * grant a client read access to the mileage log.
 */

import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';
import { requireAccessAuth } from '../auth';
import {
  apiError,
  methodNotAllowed,
  setBaselineSecurityHeaders,
  setHtmlSecurityHeaders,
} from '../lib/http';
import type { Env } from '../types';

export const MCP_READ_SCOPE = 'mileage:read';
export const MCP_WRITE_SCOPE = 'mileage:write';
export const MCP_SCOPES = [MCP_READ_SCOPE, MCP_WRITE_SCOPE] as const;
/** Single-owner app: every grant belongs to the person Cloudflare Access let in. */
const OWNER_USER_ID = 'owner';

export async function handleAuthorize(request: Request, env: Env): Promise<Response> {
  const unauthorized = await requireAccessAuth(request, env);
  if (unauthorized !== null) {
    return unauthorized;
  }
  const oauth = env.OAUTH_PROVIDER;
  if (oauth === undefined) {
    return apiError(500, 'server_misconfigured', 'OAuth provider is not available');
  }

  if (request.method === 'GET') {
    let details: ConsentDescription;
    let consent: Awaited<ReturnType<typeof oauth.beginConsent>>;
    try {
      const authRequest = await oauth.parseAuthRequest(request);
      details = await oauth.describeConsent(authRequest);
      consent = await oauth.beginConsent(authRequest);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Invalid authorization request';
      return htmlResponse(errorPage(message), new Headers(), 400);
    }
    return htmlResponse(consentPage(details, consent.handle), consent.headers);
  }

  if (request.method === 'POST') {
    const form = await request.formData();
    const handle = String(form.get('handle') ?? '');
    try {
      if (form.get('decision') !== 'approve') {
        const denied = await oauth.denyConsent(request, handle);
        denied.headers.set('Location', denied.redirectTo);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      const approved = await oauth.approveConsent(request, handle, { scope: [...MCP_SCOPES] });
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request,
        userId: OWNER_USER_ID,
        metadata: { label: 'Mileage Tracker MCP' },
        scope: [...MCP_SCOPES],
        props: { userId: OWNER_USER_ID },
      });
      approved.headers.set('Location', redirectTo);
      return new Response(null, { status: 302, headers: approved.headers });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Authorization failed';
      return htmlResponse(errorPage(message), new Headers(), 400);
    }
  }

  return methodNotAllowed(['GET', 'POST']);
}

const escape = (value: string): string => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

function htmlResponse(html: string, headers: Headers, status = 200): Response {
  headers.set('Content-Type', 'text/html; charset=utf-8');
  setBaselineSecurityHeaders(headers);
  setHtmlSecurityHeaders(headers);
  return new Response(html, { status, headers });
}

const PAGE_STYLE = `
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 30rem; margin: 3rem auto; padding: 0 1.25rem; color: #1d2220; }
  h1 { font-size: 1.35rem; line-height: 1.3; }
  .note { color: #4b544f; }
  .warn { background: #fff4e0; border-left: 4px solid #c77700; padding: .6rem .8rem; }
  button { font: inherit; padding: .6rem 1.2rem; border-radius: .5rem; border: 1px solid #1d2220; cursor: pointer; }
  button[value=approve] { background: #1d2220; color: #fff; }
  .actions { display: flex; gap: .75rem; margin-top: 1.5rem; }
`;

function consentPage(details: ConsentDescription, handle: string): string {
  const name = escape(details.clientName);
  const origin = details.clientDomain
    ? `Published by <strong>${escape(details.clientDomain)}</strong>.`
    : 'This app registered itself; its name is not verified.';
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Allow ${name}?</title>
<style>${PAGE_STYLE}</style>
<h1>Allow ${name} to read and change your mileage log?</h1>
<p class="note">${origin} Access will be sent to <strong>${escape(details.redirectHost)}</strong>.</p>
${
  details.redirectIsLoopback
    ? '<p class="warn"><strong>This sends access to an app on your computer.</strong> Continue only if you just started connecting from it.</p>'
    : ''
}
<p>It will be able to list and total your trips, add trips, change categories, notes, addresses and review status, and delete trips. It will also be able to list, create, and update your saved places (names, addresses, coordinates, radii, and categories), and read time totals per Tempo activity for local days or weeks (activity names, times and totals only; comments and categories are never shared).</p>
<form method="post">
  <input type="hidden" name="handle" value="${escape(handle)}">
  <div class="actions">
    <button name="decision" value="approve">Allow read and write access</button>
    <button name="decision" value="deny">Deny</button>
  </div>
</form>
</html>`;
}

function errorPage(message: string): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Authorization failed</title>
<style>${PAGE_STYLE}</style>
<h1>Couldn't connect</h1>
<p>${escape(message)}</p>
<p class="note">Start the connection again from Claude.</p>
</html>`;
}
