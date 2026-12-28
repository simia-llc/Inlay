import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Preserve the shared user-state algorithm. Only its native contract binding
// differs on the verified 4.3.200 target; newer targets retain typed source.
export async function nativeUserStateCode(root, target, code) {
  if (target.genxDataBinding !== 'runtime') return code;
  const changes = [
    ['Func<Ice.Tablesets.XXXDefRow,JObject> decode=row=>{', 'Func<object,JObject> decode=nativeRow=>{dynamic row=nativeRow;'],
    ['this.CallService<Ice.Contracts.GenXDataSvcContract>(svc=>{', 'userStateCallGenx(svc=>{'],
    [
      'var row=svc.GetByID(Session.CompanyID,product,type,cgc,key1,key2,listed.Key3).XXXDef.Single();',
      'var row=userStateNativeRows((object)svc.GetByID(Session.CompanyID,product,type,cgc,key1,key2,listed.Key3).XXXDef).Single();'
    ],
    ['Ice.Tablesets.GenXDataTableset ds=null;', 'dynamic ds=null;'],
    ['var current=ds==null?null:ds.XXXDef.SingleOrDefault();', 'dynamic current=ds==null?null:userStateNativeRows((object)ds.XXXDef).SingleOrDefault();'],
    ['decode(row)', 'decode((object)row)'],
    ['decode(current)', 'decode((object)current)'],
    ['new Ice.Tablesets.GenXDataTableset()', 'System.Activator.CreateInstance(userStateGenxTableset)'],
    [
      'svc.GetNewXXXDef(ref ds,Session.CompanyID,product,type,cgc,key1,key2);',
      'ds=userStateGenxByRef(userStateGenxNew,(object)svc,new object[]{(object)ds,Session.CompanyID,product,type,cgc,key1,key2});'
    ],
    ['svc.Update(ref ds);', 'ds=userStateGenxByRef(userStateGenxUpdate,(object)svc,new object[]{(object)ds});'],
    ['Ice.Tablesets.GenXDataTableset purgeSet=', 'dynamic purgeSet='],
    ['svc.Update(ref purgeSet);', 'purgeSet=userStateGenxByRef(userStateGenxUpdate,(object)svc,new object[]{(object)purgeSet});'],
    ['current=ds.XXXDef.Single();', 'current=userStateNativeRows((object)ds.XXXDef).Single();'],
    [
      'var before=JObject.FromObject(current).ToObject<Ice.Tablesets.XXXDefRow>();',
      'dynamic before=JObject.FromObject((object)current).ToObject(((object)current).GetType());'
    ]
  ];
  for (const [before, after] of changes) {
    if (!code.includes(before)) throw Error(`2024 GenXData binding no longer matches its shared source: ${before}`);
    code = code.replaceAll(before, after);
  }
  if (/Ice\.Tablesets\.(?:XXXDefRow|GenXDataTableset)|CallService<Ice\.Contracts\.GenXDataSvcContract>/.test(code))
    throw Error('Unresolved static GenXData binding in the 2024 candidate');
  const helper = (await readFile(resolve(root, 'server/legacy-genx-service.cs'), 'utf8')).replace(/\r\n/g, '\n');
  return helper + '\n' + code;
}
