// Native Epicor clients expose the completed column-change Observable either
// on the DataView or its table. Keep the factory's actual receiver and lifetime.
// The 2024.2 client bundle invokes table.onColumnChangeCompleted(); this is the
// same owned DataView event, not a search for another transaction's table.
export function nativeColumnChangeFactory(view) {
  const receiver = typeof view?.onColumnChangeCompleted === 'function' ? view :
    typeof view?.table?.onColumnChangeCompleted === 'function' ? view.table : undefined;
  return receiver && ((...args) => receiver.onColumnChangeCompleted(...args));
}
