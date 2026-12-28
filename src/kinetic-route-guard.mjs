// Kinetic decides whether a screen may be left in its route guard: every route's canDeactivate runs the routing
// activity (activityName "EpRoutingActivity", phase onAfterActivity) and asks each registered handler. A handler's
// result is the arguments object; when its canDeactivate is false, Kinetic cancels the navigation and puts the
// address back. Kinetic waits for a handler that answers with a Promise of its own window.
//
// Inlay registers one handler per open app. With no unsaved work it answers at once and changes nothing. With unsaved
// work it runs the app's ordinary leave question (Save, Discard, Stay) and keeps the screen unless the work was saved
// or discarded. The routing activity and the router are found in the Kinetic object manager, the way Inlay finds its
// other Kinetic services; when either is missing, nothing is registered and leaving behaves as before.
const PHASE = 'onAfterActivity';

export function findKineticRouting(trans) {
  let manager, routing, router;
  try {
    manager = trans?.epSharedService?.epObjectManagerSvc;
    const services = manager?.services;
    const list = Array.isArray(services) ? services : [];
    routing = list.find(service => service?.activityName === 'EpRoutingActivity');
    // The Kinetic session service holds the application router (2024.2 to 2026.100).
    const session = manager?.getServiceByName?.('EpSessionService');
    router = [session, ...list].map(service => service?.router).find(value => typeof value?.getCurrentNavigation === 'function');
  } catch { return null; }
  if (typeof routing?.registerHandler !== 'function' || typeof routing?.unregisterHandler !== 'function') return null;
  const usable = router && typeof router.events?.subscribe === 'function' && typeof router.getCurrentNavigation === 'function';
  return { routing, router: usable ? router : null };
}

// lifecycle: the host lifecycle (host-lifecycle.mjs). windowRef: the Kinetic window, whose Promise Kinetic recognises.
export function guardKineticDeparture({ trans, lifecycle, id, windowRef = globalThis.window, find = findKineticRouting }) {
  const found = find(trans);
  if (!found) return Object.freeze({ active: false, router: null, close() {} });
  const { routing, router } = found;
  const KineticPromise = typeof windowRef?.Promise === 'function' ? windowRef.Promise : Promise;
  const handlerId = `inlay-departure-${id}`;
  let closed = false;
  // Whether to ask: unsaved work, or a state that cannot be read (the leave question then offers Leave anyway or Stay).
  const ask = () => {
    try { return lifecycle.api.state().dirty === true; } catch (error) { return error?.code !== 'HOST_CLOSED'; }
  };
  // Kinetic gives its handler no error path: a rejected answer would leave the navigation waiting forever, so this
  // answer always resolves.
  const handler = args => {
    if (closed || !args || typeof args !== 'object' || args.canDeactivate === false || !ask()) return args;
    return new KineticPromise(resolve => {
      let asked;
      try { asked = lifecycle.prepare({ key: `kinetic-route-${id}`, reason: 'kinetic-navigation' }); }
      catch (error) { if (error?.code !== 'HOST_CLOSED') args.canDeactivate = false; resolve(args); return; }
      Promise.resolve(asked).then(departure => {
        if (departure?.status !== 'accepted') { args.canDeactivate = false; return; }
        try { departure.commit(); } catch { args.canDeactivate = false; }
      }, error => {
        // A closed app has nothing left to keep; any other failure keeps the screen and its work.
        if (error?.code !== 'HOST_CLOSED') args.canDeactivate = false;
      }).finally(() => resolve(args));
    });
  };
  try { routing.registerHandler(PHASE, handler, handlerId); }
  catch { return Object.freeze({ active: false, router: null, close() {} }); }
  return Object.freeze({
    active: true,
    router,
    close() {
      if (closed) return;
      closed = true;
      try { routing.unregisterHandler(handlerId); } catch { /* Kinetic may already be gone with the page. */ }
    }
  });
}
