oSuccess=false;oManifest="";oMessage="";
try { oManifest=UsePackageContext(iContext).Manifest;oSuccess=true; } catch(Exception ex) { oMessage=ex.Message; }
