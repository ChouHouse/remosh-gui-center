// A small zip reader and writer, with no dependencies, for app packages
// (.rgapp, see server/apps/packages/). Only what packages need:
//   readZip(buffer, { maxFiles, maxBytes }) -> [{ name, data }]   (files only, in archive order)
//   writeZip([{ name, data }]) -> Buffer                          (deflated; for the samples and tests)
// The reader follows the central directory, takes "stored" and "deflate"
// entries, checks each file's CRC and refuses encrypted entries, zip64 and
// archives spread over several disks. Directory entries are skipped.
import { Buffer } from 'node:buffer';
import zlib from 'node:zlib';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

// err.reason names the problem for the caller: not-zip, multi-disk, zip64,
// encrypted, too-many-files, too-large, unsupported, damaged.
const zipError = (reason, message) => Object.assign(new Error(message), { code: 'bad-package', reason });

function findEnd(buf) {
  // The end record is 22 bytes plus a comment of up to 65535 bytes.
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === EOCD) return i;
  }
  throw zipError('not-zip', 'Not a zip file');
}

export function readZip(buf, { maxFiles = 500, maxBytes = 20 * 1024 * 1024 } = {}) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw zipError('not-zip', 'Not a zip file');
  const end = findEnd(buf);
  const disk = buf.readUInt16LE(end + 4);
  const cdDisk = buf.readUInt16LE(end + 6);
  const count = buf.readUInt16LE(end + 10);
  const cdSize = buf.readUInt32LE(end + 12);
  const cdOffset = buf.readUInt32LE(end + 16);
  if (disk !== 0 || cdDisk !== 0) throw zipError('multi-disk', 'Zip files on several disks are not supported');
  if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) throw zipError('zip64', 'Zip64 archives are not supported');
  if (cdOffset + cdSize > end) throw zipError('damaged', 'Damaged zip file');
  if (count > maxFiles) throw zipError('too-many-files', `More than ${maxFiles} files`);
  const files = [];
  let total = 0;
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > end || buf.readUInt32LE(p) !== CENTRAL) throw zipError('damaged', 'Damaged zip file');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localAt = buf.readUInt32LE(p + 42);
    const rawName = buf.subarray(p + 46, p + 46 + nameLen);
    // bit 11: the name is UTF-8; otherwise it is CP437, which is the same for ASCII
    const name = flags & 0x800 ? rawName.toString('utf8') : rawName.toString('latin1');
    p += 46 + nameLen + extraLen + commentLen;
    if (flags & 0x1) throw zipError('encrypted', 'Encrypted zip files are not supported');
    if (csize === 0xffffffff || usize === 0xffffffff || localAt === 0xffffffff) throw zipError('zip64', 'Zip64 archives are not supported');
    if (name.endsWith('/')) continue; // a folder
    if (method !== 0 && method !== 8) throw zipError('unsupported', `Unsupported compression in "${name}"`);
    total += usize;
    if (total > maxBytes) throw zipError('too-large', `Unpacked size is more than ${maxBytes} bytes`);
    if (localAt + 30 > buf.length || buf.readUInt32LE(localAt) !== LOCAL) throw zipError('damaged', 'Damaged zip file');
    const start = localAt + 30 + buf.readUInt16LE(localAt + 26) + buf.readUInt16LE(localAt + 28);
    if (start + csize > buf.length) throw zipError('damaged', 'Damaged zip file');
    const raw = buf.subarray(start, start + csize);
    let data;
    try {
      data = method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, usize) });
    } catch {
      throw zipError('damaged', `Damaged entry "${name}"`);
    }
    if (data.length !== usize || zlib.crc32(data) !== crc) throw zipError('damaged', `Damaged entry "${name}"`);
    files.push({ name, data });
  }
  return files;
}

// DOS date and time of now, as zip headers keep them.
function dosTime(d = new Date()) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

export function writeZip(files) {
  const { time, date } = dosTime();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data: input } of files) {
    const data = Buffer.isBuffer(input) ? input : Buffer.from(input);
    const nameBuf = Buffer.from(name, 'utf8');
    const deflated = zlib.deflateRawSync(data);
    const stored = deflated.length >= data.length;
    const body = stored ? data : deflated;
    const crc = zlib.crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(LOCAL, 0);
    head.writeUInt16LE(20, 4); // version needed
    head.writeUInt16LE(0x800, 6); // UTF-8 names
    head.writeUInt16LE(stored ? 0 : 8, 8);
    head.writeUInt16LE(time, 10);
    head.writeUInt16LE(date, 12);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(body.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBuf.length, 26);
    locals.push(head, nameBuf, body);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(CENTRAL, 0);
    cen.writeUInt16LE(20, 4); // made by
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x800, 8);
    cen.writeUInt16LE(stored ? 0 : 8, 10);
    cen.writeUInt16LE(time, 12);
    cen.writeUInt16LE(date, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(body.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    centrals.push(cen, nameBuf);
    offset += head.length + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
