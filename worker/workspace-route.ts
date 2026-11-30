import { getPath } from 'hono/utils/url';
import { workspaceIdPattern } from './workspace';

const publicEndpoints = new Set([
  '/signup',
  '/widget.js',
  '/api/subscribe',
  '/api/confirm',
  '/api/unsubscribe',
  '/api/keep',
  '/api/resend/webhook',
]);
const publicPublicationPath = (path: string) =>
  publicEndpoints.has(path) ||
  /^\/(confirm|unsubscribe|keep|media)\/[^/]+$/.test(path);

type Route = {
  kind: 'public' | 'api' | 'studio' | 'legacy' | 'invalid';
  id: string;
  path: string;
};

export function workspaceRoute(request: Request): Route {
  const pathname = getPath(request);
  const scoped = /^(\/api\/w|\/studio\/w|\/p)(?:\/([^/]+))?(\/.*)?$/.exec(
    pathname,
  );
  if (scoped) {
    const [, prefix, id = '', suffix = ''] = scoped;
    if (workspaceIdPattern.test(id)) {
      if (prefix === '/p' && publicPublicationPath(suffix))
        return { kind: 'public', id, path: suffix };
      if (prefix === '/studio/w')
        return { kind: 'studio', id, path: '/studio' + suffix };
      if (prefix === '/api/w' && suffix) {
        const path = '/api' + suffix;
        if (
          !publicPublicationPath(path) &&
          (!path.startsWith('/api/studio/') ||
            /^\/api\/studio\/(?:session|team(?:\/[^/]+)?)$/.test(path))
        )
          return { kind: 'api', id, path };
      }
    }
    return { kind: 'invalid', id, path: pathname };
  }
  return {
    kind: publicPublicationPath(pathname) ? 'public' : 'legacy',
    id: 'default',
    path: pathname,
  };
}

export const workspaceRouterOptions = {
  getPath: (request: Request) => workspaceRoute(request).path,
};
