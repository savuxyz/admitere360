export const ID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';

// [metoda, cale, handler, raw]; handlerul primeste (req, res, partea din cale, corpul cererii)
// raw = corpul cererii e chiar fisierul, nu JSON
export function rutare(rute) {
  const compilate = rute.map(([m, cale, handler, raw]) => [m, new RegExp(`^${cale}$`), handler, Boolean(raw)]);
  return (method, path) => {
    for (const [m, re, handler, raw] of compilate) {
      const match = m === method && re.exec(path);
      if (match) return { handler: (req, res, body) => handler(req, res, match[1], body), raw };
    }
  };
}
