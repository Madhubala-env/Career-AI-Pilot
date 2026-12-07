import { auth, getGmailAccessToken } from './firebase';

const DEFAULT_TIMEOUT_MS = 60_000;
const FAST_TIMEOUT_MS = 15_000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Request timed out while waiting for the server. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function buildAuthHeaders(
  includeGmailToken: boolean,
  optionalGmailToken: boolean,
  contentTypeJson: boolean
): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to perform this action.');
  }
  const token = await user.getIdToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (contentTypeJson) {
    headers['Content-Type'] = 'application/json';
  }
  if (includeGmailToken || optionalGmailToken) {
    const gmailToken = getGmailAccessToken();
    if (!gmailToken && includeGmailToken) {
      throw new Error('Gmail session token is not active. Please connect or reconnect Gmail first.');
    }
    if (gmailToken) {
      headers['X-Gmail-Access-Token'] = gmailToken;
    }
  }
  return headers;
}

async function parseApiResponse<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    if (res.status === 429) {
      const retryAfter = res.headers.get('Retry-After');
      throw new Error(
        data.error ||
          `Rate limit reached. Please wait ${retryAfter ? `${retryAfter} seconds` : 'a moment'} before trying again.`
      );
    }
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function apiGetJson<T>(
  url: string,
  options?: { includeGmailToken?: boolean; optionalGmailToken?: boolean; timeoutMs?: number }
): Promise<T> {
  const headers = await buildAuthHeaders(
    Boolean(options?.includeGmailToken),
    Boolean(options?.optionalGmailToken),
    false
  );
  const res = await fetchWithTimeout(
    url,
    { method: 'GET', headers },
    options?.timeoutMs ?? FAST_TIMEOUT_MS
  );
  return parseApiResponse<T>(res);
}

export async function apiPostJson<T>(
  url: string,
  body: unknown,
  options?: { includeGmailToken?: boolean; optionalGmailToken?: boolean; timeoutMs?: number }
): Promise<T> {
  const headers = await buildAuthHeaders(
    Boolean(options?.includeGmailToken),
    Boolean(options?.optionalGmailToken),
    true
  );
  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    },
    options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
  );
  return parseApiResponse<T>(res);
}

export async function apiUploadFile<T>(url: string, file: File, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  const headers = await buildAuthHeaders(false, false, false);
  const formData = new FormData();
  formData.append('file', file);

  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers,
      body: formData,
    },
    timeoutMs
  );
  return parseApiResponse<T>(res);
}
