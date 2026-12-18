'use strict';
/**
 * Zero-Knowledge Password-Authenticated File Encryption (NXENC001)
 * Cross-platform compatible between Nortix Talk+ Desktop and Android.
 * - KDF: PBKDF2-HMAC-SHA256 (100,000 iterations, 16-byte random salt -> 256-bit key)
 * - AEAD: Chunked AES-256-GCM (1 MiB chunks, per-chunk IV + AAD binding chunk index & final-chunk flag)
 * Without the exact password, not a single byte can be decrypted or authenticated.
 */
const crypto = require('crypto');
const fs = require('fs');

const MAGIC = Buffer.from('NXENC001', 'ascii'); // 8 bytes
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const KDF_ITERS = 100000;
const CHUNK_SIZE = 1024 * 1024; // 1 MiB

function deriveKey(password, salt) {
  const pw = String(password || '');
  if (!pw.length) throw new Error('empty-password');
  return crypto.pbkdf2Sync(Buffer.from(pw, 'utf8'), salt, KDF_ITERS, 32, 'sha256');
}

function makeChunkIv(baseIv, chunkIdx) {
  const iv = Buffer.from(baseIv);
  iv[8] ^= (chunkIdx >>> 24) & 0xff;
  iv[9] ^= (chunkIdx >>> 16) & 0xff;
  iv[10] ^= (chunkIdx >>> 8) & 0xff;
  iv[11] ^= chunkIdx & 0xff;
  return iv;
}

function makeAad(chunkIdx, isLast) {
  const aad = Buffer.alloc(13);
  MAGIC.copy(aad, 0);
  aad.writeUInt32BE(chunkIdx >>> 0, 8);
  aad[12] = isLast ? 1 : 0;
  return aad;
}

function isLockedBuf(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 36 && buf.subarray(0, 8).equals(MAGIC);
}

function isLockedFile(filePath) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const hdr = Buffer.alloc(8);
    const n = fs.readSync(fd, hdr, 0, 8, 0);
    return n === 8 && hdr.equals(MAGIC);
  } catch (e) {
    return false;
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch (e) {}
  }
}

function encryptFile(srcPath, dstPath, password) {
  const salt = crypto.randomBytes(SALT_LEN);
  const baseIv = crypto.randomBytes(IV_LEN);
  const key = deriveKey(password, salt);
  const stat = fs.statSync(srcPath);
  const total = stat.size;

  const inFd = fs.openSync(srcPath, 'r');
  const outFd = fs.openSync(dstPath, 'w', 0o600);
  try {
    fs.writeSync(outFd, MAGIC);
    fs.writeSync(outFd, salt);
    fs.writeSync(outFd, baseIv);

    const buf = Buffer.alloc(Math.min(CHUNK_SIZE, Math.max(1, total)));
    let offset = 0;
    let chunkIdx = 0;

    if (total === 0) {
      const iv = makeChunkIv(baseIv, 0);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(makeAad(0, true));
      const enc = Buffer.concat([cipher.update(Buffer.alloc(0)), cipher.final()]);
      const tag = cipher.getAuthTag();
      const lenBuf = Buffer.alloc(4);
      lenBuf.writeUInt32BE(0, 0);
      fs.writeSync(outFd, lenBuf);
      fs.writeSync(outFd, enc);
      fs.writeSync(outFd, tag);
      return;
    }

    while (offset < total) {
      const toRead = Math.min(CHUNK_SIZE, total - offset);
      const n = fs.readSync(inFd, buf, 0, toRead, offset);
      if (n <= 0) break;
      offset += n;
      const isLast = offset >= total;
      const plain = buf.subarray(0, n);
      const iv = makeChunkIv(baseIv, chunkIdx);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(makeAad(chunkIdx, isLast));
      const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
      const tag = cipher.getAuthTag();
      const lenBuf = Buffer.alloc(4);
      lenBuf.writeUInt32BE(n >>> 0, 0);
      fs.writeSync(outFd, lenBuf);
      fs.writeSync(outFd, enc);
      fs.writeSync(outFd, tag);
      chunkIdx++;
    }
  } finally {
    try { fs.closeSync(inFd); } catch (e) {}
    try { fs.closeSync(outFd); } catch (e) {}
  }
}

function decryptFile(srcPath, dstPath, password) {
  const stat = fs.statSync(srcPath);
  if (stat.size < 8 + SALT_LEN + IV_LEN + 4 + TAG_LEN) throw new Error('corrupt');
  const inFd = fs.openSync(srcPath, 'r');
  const tmpPath = dstPath + '.nxtmp_' + process.pid + '_' + Date.now();
  let outFd = null;
  try {
    const hdr = Buffer.alloc(8 + SALT_LEN + IV_LEN);
    if (fs.readSync(inFd, hdr, 0, hdr.length, 0) !== hdr.length) throw new Error('corrupt');
    if (!hdr.subarray(0, 8).equals(MAGIC)) throw new Error('not-encrypted');
    const salt = hdr.subarray(8, 24);
    const baseIv = hdr.subarray(24, 36);
    const key = deriveKey(password, salt);

    outFd = fs.openSync(tmpPath, 'w', 0o600);
    let pos = hdr.length;
    let chunkIdx = 0;
    let sawLast = false;
    const lenBuf = Buffer.alloc(4);

    while (pos < stat.size) {
      if (pos + 4 > stat.size) throw new Error('corrupt');
      fs.readSync(inFd, lenBuf, 0, 4, pos);
      pos += 4;
      const plainLen = lenBuf.readUInt32BE(0);
      if (plainLen > CHUNK_SIZE || pos + plainLen + TAG_LEN > stat.size) throw new Error('corrupt');
      const cipherAndTag = Buffer.alloc(plainLen + TAG_LEN);
      if (fs.readSync(inFd, cipherAndTag, 0, cipherAndTag.length, pos) !== cipherAndTag.length) throw new Error('corrupt');
      pos += cipherAndTag.length;

      const isLast = pos === stat.size;
      const ciphertext = cipherAndTag.subarray(0, plainLen);
      const tag = cipherAndTag.subarray(plainLen);

      const iv = makeChunkIv(baseIv, chunkIdx);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(makeAad(chunkIdx, isLast));
      decipher.setAuthTag(tag);
      let plain;
      try {
        plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      } catch (authErr) {
        throw new Error('wrong-password');
      }
      if (plain.length > 0) fs.writeSync(outFd, plain);
      if (isLast) sawLast = true;
      chunkIdx++;
    }
    if (!sawLast) throw new Error('wrong-password');
    fs.closeSync(outFd);
    outFd = null;
    fs.renameSync(tmpPath, dstPath);
  } catch (err) {
    if (outFd !== null) try { fs.closeSync(outFd); } catch (e) {}
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (e) {}
    throw err;
  } finally {
    try { fs.closeSync(inFd); } catch (e) {}
  }
}

module.exports = { encryptFile, decryptFile, isLockedFile, isLockedBuf };
