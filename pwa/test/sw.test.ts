import { describe, expect, it } from 'vitest';
import '../public/sw-core.js';

interface SWCore {
  CACHE_NAME: string;
  classifyRequest(r: { url: string; method: string; mode?: string }, origin: string): string;
  isCacheableResponse(r: unknown): boolean;
  isCacheableAsset(r: unknown): boolean;
  isOldCache(name: string): boolean;
}
const core = (globalThis as unknown as { SWCore: SWCore }).SWCore;
const origin = 'https://mileage.example.test';
const get = (path: string, mode = 'cors') => ({ url: origin + path, method: 'GET', mode });

function res(init: Partial<{ status: number; type: string; redirected: boolean; url: string; cc: string }> = {}) {
  return {
    status: 200,
    type: 'basic',
    redirected: false,
    url: origin + '/',
    headers: new Headers(init.cc ? { 'Cache-Control': init.cc } : {}),
    ...init,
  };
}

describe('service worker routing', () => {
  it('never caches API, Access or authorize paths, even for navigations', () => {
    for (const p of ['/api/trips', '/api', '/api/export.csv?year=2026', '/cdn-cgi/access/login', '/cdn-cgi/access/authorized', '/authorize']) {
      expect(core.classifyRequest(get(p), origin)).toBe('bypass');
      expect(core.classifyRequest(get(p, 'navigate'), origin)).toBe('bypass');
    }
  });

  it('bypasses cross-origin Access hosts and non-GET requests', () => {
    expect(core.classifyRequest({ url: 'https://team.cloudflareaccess.com/x', method: 'GET' }, origin)).toBe('bypass');
    expect(core.classifyRequest({ url: origin + '/assets/a.js', method: 'POST' }, origin)).toBe('bypass');
    expect(core.classifyRequest({ url: 'not a url', method: 'GET' }, origin)).toBe('bypass');
  });

  it('treats app navigations as network-first and built assets as cacheable', () => {
    expect(core.classifyRequest(get('/', 'navigate'), origin)).toBe('navigate');
    expect(core.classifyRequest(get('/review', 'navigate'), origin)).toBe('navigate');
    expect(core.classifyRequest(get('/assets/index-abc.js'), origin)).toBe('asset');
    expect(core.classifyRequest(get('/icon.svg'), origin)).toBe('asset');
    expect(core.classifyRequest(get('/something-else.json'), origin)).toBe('bypass');
  });

  it('only stores plain, non-redirected 200 responses', () => {
    expect(core.isCacheableResponse(res())).toBe(true);
    expect(core.isCacheableResponse(res({ type: 'opaque' }))).toBe(false);
    expect(core.isCacheableResponse(res({ type: 'opaqueredirect', status: 0 }))).toBe(false);
    expect(core.isCacheableResponse(res({ redirected: true }))).toBe(false);
    expect(core.isCacheableResponse(res({ status: 302 }))).toBe(false);
    expect(core.isCacheableResponse(res({ status: 500 }))).toBe(false);
    expect(core.isCacheableResponse(res({ url: origin + '/cdn-cgi/access/login' }))).toBe(false);
    expect(core.isCacheableResponse(res({ cc: 'no-store' }))).toBe(false);
    expect(core.isCacheableResponse(null)).toBe(false);
  });

  it('never stores the HTML fallback in place of a missing asset', () => {
    const asset = (type: string) => ({ ...res(), headers: new Headers({ 'Content-Type': type }) });
    expect(core.isCacheableAsset(asset('text/javascript'))).toBe(true);
    expect(core.isCacheableAsset(asset('text/html; charset=utf-8'))).toBe(false);
    expect(core.isCacheableAsset(res({ status: 404 }))).toBe(false);
  });

  it('deletes only older versions of its own caches', () => {
    expect(core.isOldCache('mileage-shell-v0')).toBe(true);
    expect(core.isOldCache(core.CACHE_NAME)).toBe(false);
    expect(core.isOldCache('other-app-cache')).toBe(false);
  });
});
