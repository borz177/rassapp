/** 16 случайных байт кодируются в 22 символа base64url без заполнения. */
export const SIGNING_TOKEN_BYTES = 16;

/** Уже выданные 43-символьные ключи продолжают работать до отзыва/истечения. */
export const isSigningToken = token => typeof token === 'string'
  && (token.length === 22 || token.length === 43) && !/[^A-Za-z0-9_-]/.test(token);

export const isSigningPath = path => ['/s', '/s/', '/sign', '/sign/'].includes(path);

export const signingUrl = (origin, token) =>
  `${origin.replace(/\/$/, '')}/${token.length === 22 ? 's' : 'sign'}#${token}`;
