/** ¿Es leche recién ordeñada? Igual que en el servidor: el nombre empieza por «Leche» y no es en polvo, condensada ni evaporada. */
export function esNombreLeche(nombre: string | null | undefined): boolean {
  const n = String(nombre || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();
  return /^leche\b/.test(n) && !/polvo|condensada|evaporada/.test(n);
}
