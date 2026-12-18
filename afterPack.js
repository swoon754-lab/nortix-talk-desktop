'use strict';
/** afterPack: sets the Windows .exe icon + version info with pure JS (resedit), so no Wine is needed on Linux. */
const fs = require('fs');
const path = require('path');

exports.default = async function (ctx) {
  if (ctx.electronPlatformName !== 'win32') return;
  const ResEdit = await import('resedit');
  const R = ResEdit.default || ResEdit;
  const exeName = ctx.packager.appInfo.productFilename;
  let exe = path.join(ctx.appOutDir, (ctx.packager.platformSpecificBuildOptions.executableName || exeName) + '.exe');
  if (!fs.existsSync(exe)) exe = fs.readdirSync(ctx.appOutDir).filter((f) => f.endsWith('.exe')).map((f) => path.join(ctx.appOutDir, f))[0];
  const ver = ctx.packager.appInfo.version;
  const icoFile = R.Data.IconFile.from(fs.readFileSync(path.join(__dirname, 'build', 'icon.ico')));

  const data = fs.readFileSync(exe);
  const pe = R.NtExecutable.from(data, { ignoreCert: true });
  const res = R.NtExecutableResource.from(pe);

  const groups = R.Resource.IconGroupEntry.fromEntries(res.entries);
  const groupId = groups.length ? groups[0].id : 1;
  const lang = groups.length ? groups[0].lang : 1033;
  R.Resource.IconGroupEntry.replaceIconsForResource(res.entries, groupId, lang, icoFile.icons.map((i) => i.data));

  const vis = R.Resource.VersionInfo.fromEntries(res.entries);
  const vi = vis.length ? vis[0] : R.Resource.VersionInfo.createEmpty();
  const [a, b, c] = ver.split('.').map((x) => parseInt(x, 10) || 0);
  vi.setFileVersion(a, b, c, 0, 1033);
  vi.setProductVersion(a, b, c, 0, 1033);
  const langs = vi.getAllLanguagesForStringValues();
  const target = langs.length ? langs[0] : { lang: 1033, codepage: 1200 };
  vi.setStringValues(target, {
    FileDescription: 'Nortix Talk+',
    ProductName: 'Nortix Talk+',
    CompanyName: 'Nortix',
    LegalCopyright: '© Nortix',
    OriginalFilename: path.basename(exe),
    InternalName: 'NortixTalkPlus',
    FileVersion: ver,
    ProductVersion: ver,
  });
  vi.outputToResourceEntries(res.entries);

  res.outputResource(pe);
  fs.writeFileSync(exe, Buffer.from(pe.generate()));
  console.log('  • resedit: icon + version info set on', path.basename(exe));
};
