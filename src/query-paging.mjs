// The Epicor paging helper takes Int32 page numbers and page sizes. There is no
// Inlay-selected row ceiling; omitting paging requests the ordinary complete result.
export function validateQueryPaging(paging) {
  if (paging === undefined || paging === null) return null;
  if (typeof paging !== 'object' || Array.isArray(paging)) throw Error('Paging must be an object');
  for (const name of ['page', 'pageSize'])
    if (!Number.isInteger(paging[name]) || paging[name] < 1 || paging[name] > 2147483647)
      throw Error(`${name} must be a positive native Int32`);
  return { page: paging.page, pageSize: paging.pageSize };
}
export async function* queryPages(read, { queryId, parameters = {}, pageSize, signal } = {}) {
  let page = 1;
  for (;;) {
    signal?.throwIfAborted();
    const paging = validateQueryPaging({ page, pageSize });
    const result = await read({ queryId, parameters, paging }, { signal });
    if (result?.paging?.page !== page || result?.paging?.pageSize !== pageSize || typeof result?.paging?.hasMore !== 'boolean')
      throw Error('Query returned no matching page information');
    yield result;
    if (!result.paging.hasMore) return;
    if (!result.rows?.length) throw Error('Query reported more pages without making progress');
    page++;
  }
}
