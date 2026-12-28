import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { HOST_ENTRY_CONTRACT, HOST_ENTRY_SECTIONS, hostEntryTemplateDigest } from '../src/host-entry-template.mjs';

// Native post-setup exports contain an empty receipt and are backups, never
// fresh-install candidates. Installation artifacts must carry the full payload.
export async function verifyFrameworkInstallation({ descriptor, carrier, core }) {
  assert.equal(descriptor.schema,'inlay/framework-assets/1');
  assert.equal(descriptor.profile,'v2');
  assert.equal(carrier.LibraryId,descriptor.carrierLibrary);
  assert.equal(carrier.Library.GlobalID,descriptor.carrierGlobalId);
  assert.equal(carrier.Library.Disabled,false);assert.equal(carrier.Library.Private,false);
  assert.equal(carrier.Library.Functions.length,descriptor.hostEntry?2:1);
  const payload=carrier.Library.Functions.find(f=>f.FunctionID==='Payload');
  assert.ok(payload,'Missing carrier Payload function');
  assert.equal(payload.Disabled,false);assert.equal(payload.Invalid,false);
  assert.equal(Buffer.byteLength(payload.Notes),descriptor.bytes,'Carrier byte count differs');
  assert.equal(createHash('sha256').update(payload.Notes).digest('hex'),descriptor.sha256,'Carrier digest differs');
  const assets=JSON.parse(payload.Notes),content=JSON.parse(assets.content);
  assert.equal(typeof assets.loader,'string');assert.ok(assets.loader);
  assert.equal(content.release.version,descriptor.version);assert.ok(content.transport);
  // The launch asset never carries the host entry template. The carrier's
  // HostEntry function does, as exactly the bytes the descriptor pins, and
  // those bytes must reproduce the template digest (the server recomputes it).
  assert.equal(assets.hostEntry,undefined,'The launch asset must not carry the host entry template');
  if(descriptor.hostEntry){
    const entry=carrier.Library.Functions.find(f=>f.FunctionID==='HostEntry');
    assert.ok(entry,'Missing carrier HostEntry function');assert.equal(entry.Disabled,false);assert.equal(entry.Invalid,false);
    assert.equal(Buffer.byteLength(entry.Notes),descriptor.hostEntry.bytes,'Host entry template byte count differs');
    assert.equal(createHash('sha256').update(entry.Notes).digest('hex'),descriptor.hostEntry.sha256,'Host entry template sha256 differs');
    const t=JSON.parse(entry.Notes);
    assert.equal(t.contract,HOST_ENTRY_CONTRACT);assert.equal(descriptor.hostEntry.contract,HOST_ENTRY_CONTRACT);
    assert.equal(t.id,descriptor.hostEntry.id);assert.equal(t.digest,descriptor.hostEntry.digest);
    assert.deepEqual(Object.keys(t.files).sort(),[...HOST_ENTRY_SECTIONS].sort(),'Host entry template section set differs');
    assert.equal(await hostEntryTemplateDigest(t.files),descriptor.hostEntry.digest,'Host entry template bytes differ from their digest');
  }
  if(core){
    assert.equal(core.LibraryId,descriptor.hostLibrary);
    assert.equal(core.Library.GlobalID,descriptor.hostGlobalId);
    const get=core.Library.Functions.find(f=>f.FunctionID==='GetContent');
    assert.deepEqual(JSON.parse(get.Notes),descriptor);
    const runtime=JSON.parse(get.Body).Code;
    // GetContent reads the framework file from the FileStore table (server/framework-assets.cs), never the carrier.
    assert.match(runtime,/Db\.FileStore/);assert.doesNotMatch(runtime,/\.GetLibrary\(/);
    assert.ok(runtime.includes(JSON.stringify(JSON.stringify(descriptor))),'Runtime byte pin differs from Notes descriptor');
    // A company without verified assets gets the setup-required message, never a setup screen.
    assert.match(runtime,/INLAY_SETUP_REQUIRED/);assert.doesNotMatch(runtime,/bootstrapFrameworkSetup/);
    assert.deepEqual(
      get.FunctionSignature.map(p=>[p.Response,p.ArgumentName,p.DataType]),
      [[false,'iAppId','System.String'],[true,'oJavaScript','System.String'],[true,'oContent','System.String']]
    );
    const setup=core.Library.Functions.find(f=>f.FunctionID==='FrameworkSetup');
    assert.ok(setup,'Missing FrameworkSetup');assert.match(JSON.parse(setup.Body).Code,/Session.SecurityManager/);
    assert.ok(JSON.parse(setup.Body).Code.includes(JSON.stringify(JSON.stringify(descriptor))),'Setup byte pin differs');
  }
  return {profile:descriptor.profile,bytes:descriptor.bytes,sha256:descriptor.sha256,verified:true};
}
