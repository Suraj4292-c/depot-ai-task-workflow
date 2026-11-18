let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => (onUnauthorized = fn);
export const getToken = () => localStorage.getItem('depot_token');
export const setToken = (t) => (t ? localStorage.setItem('depot_token', t) : localStorage.removeItem('depot_token'));

async function req(method, url, body) {
  const res = await fetch(`/api${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(getToken() && { Authorization: `Bearer ${getToken()}` }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && getToken()) onUnauthorized();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}
export const api = {
  get: (u) => req('GET', u),
  post: (u, b) => req('POST', u, b || {}),
  patch: (u, b) => req('PATCH', u, b),
  del: (u) => req('DELETE', u),
};
