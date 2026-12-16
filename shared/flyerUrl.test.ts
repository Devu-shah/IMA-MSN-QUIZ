import test from 'node:test';
import assert from 'node:assert/strict';
import { extractGoogleDriveFileId, parseAndValidateFlyerUrl } from './flyerUrl';

test('extractGoogleDriveFileId supports /file/d/, open?id=, and uc?id= formats', () => {
  assert.equal(
    extractGoogleDriveFileId('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz'
  );
  assert.equal(
    extractGoogleDriveFileId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz'
  );
  assert.equal(
    extractGoogleDriveFileId('https://drive.google.com/uc?export=view&id=1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    '1AbCdEfGhIjKlMnOpQrStUvWxYz'
  );
});

test('parseAndValidateFlyerUrl converts Google Drive link and emits permission warnings', () => {
  const res = parseAndValidateFlyerUrl(
    'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing'
  );
  assert.equal(res.isValid, true);
  assert.equal(res.sourceType, 'GOOGLE_DRIVE');
  assert.equal(res.driveFileId, '1AbCdEfGhIjKlMnOpQrStUvWxYz');
  assert.ok(res.displayUrl.includes('drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOpQrStUvWxYz'));
  assert.ok(res.warnings.length >= 1);
});

test('parseAndValidateFlyerUrl accepts direct HTTPS image URLs and rejects unsafe schemes or private hosts', () => {
  const ok = parseAndValidateFlyerUrl('https://cdn.example.org/events/quiz-flyer.webp');
  assert.equal(ok.isValid, true);
  assert.equal(ok.sourceType, 'EXTERNAL_HTTPS');

  assert.equal(parseAndValidateFlyerUrl('javascript:alert(1)').isValid, false);
  assert.equal(parseAndValidateFlyerUrl('data:image/png;base64,AAA').isValid, false);
  assert.equal(parseAndValidateFlyerUrl('http://cdn.example.org/flyer.png').isValid, false);
  assert.equal(parseAndValidateFlyerUrl('https://localhost:3000/img.png').isValid, false);
  assert.equal(parseAndValidateFlyerUrl('https://169.254.169.254/latest/meta-data').isValid, false);
});
