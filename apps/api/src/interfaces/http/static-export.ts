import path from 'path';

export type StaticExportRequestResolution =
  | {
      kind: 'api-404';
      candidateFiles: string[];
      fallbackToIndexHtml: false;
    }
  | {
      kind: 'asset';
      candidateFiles: string[];
      fallbackToIndexHtml: false;
    }
  | {
      kind: 'page';
      candidateFiles: string[];
      fallbackToIndexHtml: boolean;
    };

function normalizeRequestPath(requestUrl: string): string {
  const pathname = requestUrl.split('?')[0] || '/';
  if (pathname === '/') return '/';
  const trimmedPath = pathname.replace(/\/+$/, '');
  return trimmedPath || '/';
}

function pushCandidate(candidates: Set<string>, candidate: string) {
  if (!candidate) return;
  candidates.add(candidate.replace(/^\/+/, ''));
}

function isRouteDataShortcut(routePath: string): boolean {
  const basename = path.posix.basename(routePath);
  return basename !== 'index.txt' && !basename.startsWith('__next.');
}

export function resolveStaticExportRequest(
  requestUrl: string,
): StaticExportRequestResolution {
  const urlPath = normalizeRequestPath(requestUrl);

  if (urlPath === '/api' || urlPath.startsWith('/api/')) {
    return {
      kind: 'api-404',
      candidateFiles: [],
      fallbackToIndexHtml: false,
    };
  }

  if (urlPath === '/') {
    return {
      kind: 'page',
      candidateFiles: ['index.html'],
      fallbackToIndexHtml: true,
    };
  }

  const routePath = urlPath.slice(1);
  const candidateFiles = new Set<string>();
  const extension = path.posix.extname(routePath);

  if (extension) {
    pushCandidate(candidateFiles, routePath);
  }

  if (!extension) {
    pushCandidate(candidateFiles, path.posix.join(routePath, 'index.html'));
    pushCandidate(candidateFiles, `${routePath}.html`);
    return {
      kind: 'page',
      candidateFiles: [...candidateFiles],
      fallbackToIndexHtml: false,
    };
  }

  if (extension === '.txt' && isRouteDataShortcut(routePath)) {
    const routeWithoutExtension = routePath.slice(0, -extension.length);
    pushCandidate(
      candidateFiles,
      path.posix.join(routeWithoutExtension, 'index.txt'),
    );
    pushCandidate(candidateFiles, `${routeWithoutExtension}.txt`);
  }

  return {
    kind: 'asset',
    candidateFiles: [...candidateFiles],
    fallbackToIndexHtml: false,
  };
}
