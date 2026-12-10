/**
 * Home AI: the sign-in cookies end when the browser closes.
 *
 * LibreChat gives its refresh-token cookie (and the cookies that travel with it) an expiry date,
 * REFRESH_TOKEN_EXPIRY ahead, so a member stays signed in across browser restarts. This drops the
 * date from those cookies whenever one is set, which makes them session cookies: the browser
 * forgets them when it is closed. Clearing a cookie (an expiry in the past) is left alone.
 * The server-side session still ends after REFRESH_TOKEN_EXPIRY, and the browser also signs out
 * after IDLE_LOGOUT_MINUTES without activity (client/src/components/HomeAi/IdleLogout.tsx).
 */
const SESSION_ONLY = new Set(['refreshToken', 'token_provider', 'session_hint', 'openid_user_id']);

function sessionOnlyAuthCookies(_req, res, next) {
  const setCookie = res.cookie;
  res.cookie = function homeaiCookie(name, value, options) {
    if (SESSION_ONLY.has(name) && options && (options.expires || options.maxAge)) {
      const expiresAt =
        options.maxAge != null ? Date.now() + Number(options.maxAge) : new Date(options.expires).getTime();
      if (expiresAt > Date.now()) {
        const { expires: _expires, maxAge: _maxAge, ...rest } = options;
        return setCookie.call(this, name, value, rest);
      }
    }
    return setCookie.call(this, name, value, options);
  };
  next();
}

module.exports = sessionOnlyAuthCookies;
