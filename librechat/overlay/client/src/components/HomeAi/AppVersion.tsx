/**
 * Home AI: the running version, major.minor.build (VERSION file + the CI build number).
 * The server reads it from the image (HOMEAI_VERSION), so the client build stays the same
 * for every version and its layer cache keeps working. Works before sign-in too.
 */
import { useQuery } from '@tanstack/react-query';

async function fetchVersion(): Promise<string> {
  const res = await fetch('/api/homeai/version');
  if (!res.ok) {
    throw new Error(`version answered ${res.status}`);
  }
  const body = (await res.json()) as { version?: unknown };
  return typeof body.version === 'string' ? body.version : '';
}

export default function AppVersion() {
  const { data } = useQuery(['homeai', 'version'], fetchVersion, {
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  if (!data) {
    return null;
  }
  return <span data-testid="homeai-version">Home AI v{data}</span>;
}
