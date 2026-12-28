async function createHTMLProvider(env) {
  // Each policy receives its own factory instance and configuration. No hooks,
  // defaults or setConfig mutation can leak to a sibling application/policy.
  const realm = env.root.ownerDocument.defaultView;
  const module = {exports:{}};
  realm.Function('module','exports',env.readText('purify.cjs.js'))(module,module.exports);
  const factory = module.exports, policies = new Map(); let closed = false;
  // Prevent the upstream convenience path from creating a document-global
  // Trusted Types policy. A caller may supply its own explicit policy below.
  const policyRealm = new Proxy(realm,{get(target,key){return key==='trustedTypes'?undefined:Reflect.get(target,key,target);}});
  const check = () => { if(closed || env.signal.aborted)throw Object.assign(Error('Sanitizer owner closed'),{code:'HOST_CLOSED'}); };
  const policy = async (id,version,config) => {
    const engine=factory(policyRealm); if(!engine.isSupported)throw Object.assign(Error('Sanitizer DOM unsupported'),{code:'CAPABILITY_REALM_UNSUPPORTED'});
    const frozen = structuredClone(config), serialized=JSON.stringify(frozen,function(_,value){if(value instanceof RegExp)return {regexp:value.source,flags:value.flags};return value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value;});
    const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(serialized)))].map(value=>value.toString(16).padStart(2,'0')).join('');
    const identity = Object.freeze({id,version,artifactDigest:env.artifactDigest,configurationDigest:digest});
    return Object.freeze({identity,
      sanitize(text) {check();if(typeof text!=='string')throw TypeError('HTML input must be a string');return engine.sanitize(text,{...frozen,RETURN_DOM:false,RETURN_DOM_FRAGMENT:false,RETURN_TRUSTED_TYPE:false,IN_PLACE:false});},
      sanitizeDOM(text) {check();if(typeof text!=='string')throw TypeError('HTML input must be a string');return engine.sanitize(text,{...frozen,RETURN_DOM_FRAGMENT:true,RETURN_TRUSTED_TYPE:false,IN_PLACE:false});},
      sanitizeTrusted(text, trustedPolicy) {check();if(typeof text!=='string'||typeof trustedPolicy?.createHTML!=='function'||typeof trustedPolicy?.createScriptURL!=='function')throw TypeError('Supply text and an explicit Trusted Types policy');return engine.sanitize(text,{...frozen,TRUSTED_TYPES_POLICY:trustedPolicy,RETURN_TRUSTED_TYPE:true,RETURN_DOM:false,RETURN_DOM_FRAGMENT:false,IN_PLACE:false});}
    });
  };
  policies.set('default',await policy('inlay/default','1',{}));policies.set('html',await policy('inlay/html','1',{USE_PROFILES:{html:true}}));
  return {api:Object.freeze({
    sanitize(text,selected='default'){check();const handle=typeof selected==='string'?policies.get(selected):selected;if(![...policies.values()].includes(handle))throw Object.assign(Error('Foreign sanitizer policy'),{code:'POLICY_OWNERSHIP'});return handle.sanitize(text);},
    policy(name='default'){check();if(!policies.has(name))throw Error('Unknown sanitizer policy');return policies.get(name);},
    async definePolicy({id,version,config}){check();if(typeof id!=='string'||!id||typeof version!=='string'||!version||policies.has(id)||id.startsWith('inlay/'))throw Error('Unique app policy identity is required');policies.set(id,null);try{const value=await policy(id,version,config);check();policies.set(id,value);return value;}catch(error){policies.delete(id);throw error;}}
  }),dispose(){closed=true;policies.clear();}};
}
