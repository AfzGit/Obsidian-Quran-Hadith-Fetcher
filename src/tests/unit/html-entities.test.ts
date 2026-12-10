import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeHtmlEntities } from '../../core/html-entities';

test('HTML entities decode named, decimal, and hexadecimal forms',()=>{
  assert.equal(decodeHtmlEntities('a &amp; b &lt;i&gt; c &quot;d&quot; &#39;e&#39; &#x27;f&#x27;'),'a & b <i> c "d" \'e\' \'f\'');
  assert.equal(decodeHtmlEntities('a&nbsp;b'),'a b');
});

test('escaped markup stays escaped text',()=>{
  assert.equal(decodeHtmlEntities('&amp;lt;b&amp;gt;'),'&lt;b&gt;');
});

test('invalid code points stay literal instead of throwing',()=>{
  assert.equal(decodeHtmlEntities('&#9999999999; &#x110000; &#xD800;'),'&#9999999999; &#x110000; &#xD800;');
});
