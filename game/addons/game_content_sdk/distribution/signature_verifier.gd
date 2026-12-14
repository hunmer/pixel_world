## signature_verifier.gd — RSA PKCS#1 v1.5 (SHA-256) 纯 GDScript 验签
## 职责：P5 通用分发协议的签名校验。Godot 的 Crypto 类只有 sign 没有 verify，
## 故此处实现完整 RSA 验签：PEM/DER 解析（SPKI 与 PKCS#1 两种公钥格式）、
## 大数 Montgomery 模幂（16 位小端 limb）、EM 解码比对。
## 输入 payload 原始字节 + base64 签名 + 公钥 PEM；输出 {ok} 或 {ok:false, error}。
## 密钥解析结果按 PEM 字符串缓存（R² 预计算一次性开销）。

extends RefCounted

## DigestInfo(SHA-256) 前缀，19 字节（PackedByteArray 构造不是常量表达式，函数内拼装）。
const _DIGEST_INFO_HEX := "3031300d060960864801650304020105000420"
const _T_LEN := 19 + 32
const _MIN_MODULUS_BYTES := 128
const _MAX_MODULUS_BYTES := 512
const _KEY_CACHE_LIMIT := 16

static var _key_cache: Dictionary = {}


# ============================================================
# 公共入口
# ============================================================

## 解析并缓存公钥 → {ok:true, s, k, n, n_prime, r2} / {ok:false, error}。
## configure 阶段可先调用做快速失败。
static func parse_public_key(pem: String) -> Dictionary:
	if _key_cache.has(pem):
		return _key_cache[pem]
	var res := _parse_key_uncached(pem)
	if _key_cache.size() >= _KEY_CACHE_LIMIT:
		_key_cache.clear()
	_key_cache[pem] = res
	return res


## 验证 payload 签名 → {ok:true} / {ok:false, error}。
static func verify(payload: PackedByteArray, signature_b64: String, public_key_pem: String) -> Dictionary:
	var key := parse_public_key(public_key_pem)
	if not key.get("ok", false):
		return {"ok": false, "error": "公钥无效: %s" % String(key.get("error", ""))}
	var sig := Marshalls.base64_to_raw(signature_b64.strip_edges())
	if sig.size() == 0:
		return {"ok": false, "error": "签名为空或 base64 解码失败"}
	if sig.size() != int(key.k):
		return {"ok": false, "error": "签名长度 %d 与模长 %d 不符" % [sig.size(), int(key.k)]}
	var sig_limbs := _bytes_to_limbs(sig, int(key.s), key.n)
	if sig_limbs == null:
		return {"ok": false, "error": "签名数值不小于模数"}
	var m := _modpow(sig_limbs, key)
	var em := _limbs_to_bytes(m, int(key.k))
	var expected := _build_em(payload, int(key.k))
	if expected.is_empty():
		return {"ok": false, "error": "模数过短，无法容纳 SHA-256 编码块"}
	if em != expected:
		return {"ok": false, "error": "签名校验失败"}
	return {"ok": true}


# ============================================================
# PEM / DER
# ============================================================

static func _parse_key_uncached(pem: String) -> Dictionary:
	if pem.strip_edges().is_empty():
		return {"ok": false, "error": "公钥为空"}
	var spki := _pem_body(pem, "PUBLIC KEY")
	var pkcs1 := PackedByteArray()
	if spki.is_empty():
		pkcs1 = _pem_body(pem, "RSA PUBLIC KEY")
		if pkcs1.is_empty():
			return {"ok": false, "error": "缺少 PUBLIC KEY / RSA PUBLIC KEY PEM 块"}
	var rsa_der := PackedByteArray()
	if not spki.is_empty():
		var outer := _der_read(spki, 0)
		if not outer.get("ok", false) or outer.tag != 0x30:
			return {"ok": false, "error": "SPKI 顶层不是 SEQUENCE"}
		var alg := _der_read(spki, outer.start)
		if not alg.get("ok", false) or alg.tag != 0x30:
			return {"ok": false, "error": "SPKI 算法标识不是 SEQUENCE"}
		var bits := _der_read(spki, alg.end)
		if not bits.get("ok", false) or bits.tag != 0x03:
			return {"ok": false, "error": "SPKI 缺少 BIT STRING 公钥"}
		if spki[bits.start] != 0:
			return {"ok": false, "error": "BIT STRING 存在未用位"}
		rsa_der = spki.slice(bits.start + 1, bits.end)
	else:
		rsa_der = pkcs1
	var seq := _der_read(rsa_der, 0)
	if not seq.get("ok", false) or seq.tag != 0x30:
		return {"ok": false, "error": "RSAPublicKey 不是 SEQUENCE"}
	var n_int := _der_read(rsa_der, seq.start)
	if not n_int.get("ok", false) or n_int.tag != 0x02:
		return {"ok": false, "error": "RSAPublicKey 缺少模数 INTEGER"}
	var e_int := _der_read(rsa_der, n_int.end)
	if not e_int.get("ok", false) or e_int.tag != 0x02:
		return {"ok": false, "error": "RSAPublicKey 缺少指数 INTEGER"}
	# 模数。
	var n_bytes := _strip_leading_zeros(rsa_der.slice(n_int.start, n_int.end))
	var k := n_bytes.size()
	if k < _MIN_MODULUS_BYTES or k > _MAX_MODULUS_BYTES:
		return {"ok": false, "error": "模数长度 %d 字节超出支持范围 [%d, %d]" % [k, _MIN_MODULUS_BYTES, _MAX_MODULUS_BYTES]}
	if (n_bytes[k - 1] & 1) == 0:
		return {"ok": false, "error": "模数为偶数"}
	var e_bytes := _strip_leading_zeros(rsa_der.slice(e_int.start, e_int.end))
	if e_bytes.is_empty() or e_bytes.size() > 8:
		return {"ok": false, "error": "公钥指数长度无效"}
	var e := 0
	for b in e_bytes:
		e = (e << 8) | b
	if e < 3 or (e & 1) == 0:
		return {"ok": false, "error": "公钥指数 %d 无效" % e}
	# 大数域。
	var n := _bytes_to_limbs(n_bytes, 0)
	if n == null:
		return {"ok": false, "error": "模数转 limbs 失败"}
	var s: int = (n as Array).size()
	var n_prime := _neg_inverse_limb16(int((n as Array)[0]))
	var r2 := _compute_r2(s, n as Array)
	# Montgomery 域所有输入固定 s 个 limb（高位补零），避免越界读。
	(r2 as Array).resize(s)
	return {"ok": true, "s": s, "k": k, "n": n, "e": e, "n_prime": n_prime, "r2": r2}


## 提取 PEM 块体（去换行空白，base64 解码）。
static func _pem_body(pem: String, label: String) -> PackedByteArray:
	var begin := "-----BEGIN %s-----" % label
	var end := "-----END %s-----" % label
	var b_idx := pem.find(begin)
	if b_idx < 0:
		return PackedByteArray()
	var e_idx := pem.find(end, b_idx)
	if e_idx < 0:
		return PackedByteArray()
	var body := pem.substr(b_idx + begin.length(), e_idx - b_idx - begin.length())
	var cleaned := ""
	for line in body.split("\n"):
		var t := line.strip_edges()
		if not t.is_empty() and not t.begins_with("-----"):
			cleaned += t
	if cleaned.is_empty():
		return PackedByteArray()
	return Marshalls.base64_to_raw(cleaned)


## DER 元素读取 → {ok, tag, start(内容起始), end(内容结束)} / {ok:false, error}。
static func _der_read(buf: PackedByteArray, pos: int) -> Dictionary:
	if pos + 2 > buf.size():
		return {"ok": false, "error": "DER 截断"}
	var tag := buf[pos]
	var p := pos + 1
	var b := buf[p]
	p += 1
	var length := 0
	if (b & 0x80) == 0:
		length = b
	else:
		var n_len := b & 0x7f
		if n_len == 0 or n_len > 4 or p + n_len > buf.size():
			return {"ok": false, "error": "DER 长度无效"}
		for i in n_len:
			length = (length << 8) | buf[p]
			p += 1
	if p + length > buf.size():
		return {"ok": false, "error": "DER 内容越界"}
	return {"ok": true, "tag": tag, "start": p, "end": p + length}


static func _strip_leading_zeros(b: PackedByteArray) -> PackedByteArray:
	var i := 0
	while i < b.size() and b[i] == 0:
		i += 1
	return b.slice(i, b.size())


# ============================================================
# 大数（16 位小端 limb，普通 Array[int]）
# ============================================================

## 大端字节 → 恰好 s 个 limb；若值为空或装不进 s 个 limb 返回 null。
## limit 为非空数组时额外校验 value < limit（RSA 签名要求 < 模数）。
static func _bytes_to_limbs(bytes: PackedByteArray, s: int, limit: Array = []) -> Variant:
	if bytes.is_empty():
		return null
	if s <= 0:
		s = (bytes.size() + 1) >> 1
	var limbs: Array = []
	var need := (bytes.size() + 1) >> 1
	if need > s:
		return null
	limbs.resize(s)
	for i in s:
		limbs[i] = 0
	var cnt := bytes.size()
	for i in cnt:
		var limb := i >> 1
		limbs[limb] = int(limbs[limb]) | (int(bytes[cnt - 1 - i]) << ((i & 1) * 8))
	if not limit.is_empty():
		if _cmp(limbs, limit) >= 0:
			return null
	return limbs


static func _limbs_to_bytes(limbs: Array, k: int) -> PackedByteArray:
	var out := PackedByteArray()
	out.resize(k)
	for i in k:
		var byte_val := (int(limbs[i >> 1]) >> ((i & 1) * 8)) & 0xFF
		out[k - 1 - i] = byte_val
	return out


static func _trim(a: Array) -> void:
	while a.size() > 1 and int(a[a.size() - 1]) == 0:
		a.resize(a.size() - 1)


static func _eff_len(a: Array) -> int:
	var i := a.size()
	while i > 0 and int(a[i - 1]) == 0:
		i -= 1
	return i


static func _bit_len(a: Array) -> int:
	var el := _eff_len(a)
	if el == 0:
		return 0
	var t := int(a[el - 1])
	var bits := 0
	while t > 0:
		bits += 1
		t >>= 1
	return (el - 1) * 16 + bits


static func _cmp(a: Array, b: Array) -> int:
	var la := _eff_len(a)
	var lb := _eff_len(b)
	if la != lb:
		return 1 if la > lb else -1
	for i in range(la - 1, -1, -1):
		var x := int(a[i])
		var y := int(b[i])
		if x != y:
			return 1 if x > y else -1
	return 0


static func _sub(a: Array, b: Array) -> Array:
	# a ≥ b（长度可不等）。
	var out := a.duplicate()
	var borrow := 0
	for i in out.size():
		var v := int(out[i]) - (int(b[i]) if i < b.size() else 0) - borrow
		if v < 0:
			v += 65536
			borrow = 1
		else:
			borrow = 0
		out[i] = v
	_trim(out)
	return out


static func _mul(a: Array, b: Array) -> Array:
	var out: Array = []
	out.resize(a.size() + b.size())
	for i in out.size():
		out[i] = 0
	for i in a.size():
		var ai := int(a[i])
		if ai == 0:
			continue
		var carry := 0
		for j in b.size():
			var t := int(out[i + j]) + ai * int(b[j]) + carry
			out[i + j] = t & 0xFFFF
			carry = t >> 16
		var idx := i + b.size()
		while carry != 0:
			var t2 := int(out[idx]) + carry
			out[idx] = t2 & 0xFFFF
			carry = t2 >> 16
			idx += 1
	_trim(out)
	return out


static func _shift_left(a: Array, bits: int) -> Array:
	if bits <= 0:
		return a.duplicate()
	var limb_shift := bits >> 4
	var bit_shift := bits & 15
	var out: Array = []
	out.resize(a.size() + limb_shift + 1)
	for i in out.size():
		out[i] = 0
	var carry := 0
	for i in a.size():
		var v := (int(a[i]) << bit_shift) + carry
		out[i + limb_shift] = v & 0xFFFF
		carry = v >> 16
	if carry != 0:
		out[a.size() + limb_shift] = carry
	_trim(out)
	return out


static func _shift_right1(a: Array) -> Array:
	var out := a.duplicate()
	var carry := 0
	for i in range(out.size() - 1, -1, -1):
		var v := int(out[i]) | (carry << 16)
		out[i] = v >> 1
		carry = v & 1
	_trim(out)
	return out


## 经典二进制取模 x mod n（一次性 R² 计算用，无需快）。
static func _mod(x: Array, n: Array) -> Array:
	var xx := x.duplicate()
	_trim(xx)
	var bn := _bit_len(n)
	var bx := _bit_len(xx)
	if bx < bn:
		return xx
	var sh := _shift_left(n, bx - bn)
	var steps := bx - bn
	while true:
		if _cmp(xx, sh) >= 0:
			xx = _sub(xx, sh)
		if steps == 0:
			break
		steps -= 1
		sh = _shift_right1(sh)
	return xx


## -n[0]^{-1} mod 2^16（n 必须为奇数）。
static func _neg_inverse_limb16(n0: int) -> int:
	var inv := 1
	for i in 5:
		inv = (inv * (2 - n0 * inv)) & 0xFFFF
	return (65536 - inv) & 0xFFFF


## R² = 2^(32s) mod n。
static func _compute_r2(s: int, n: Array) -> Array:
	var r2_big: Array = []
	r2_big.resize(2 * s + 1)
	for i in r2_big.size():
		r2_big[i] = 0
	r2_big[2 * s] = 1
	return _mod(r2_big, n)


# ============================================================
# Montgomery 乘法（CIOS）与模幂
# ============================================================

## 返回 a·b·R^{-1} mod n，R = B^s（B=2^16）。a、b 均为 s limb 且 < n。
static func _mont_mul(a: Array, b: Array, n: Array, n_prime: int, s: int) -> Array:
	var t: Array = []
	t.resize(2 * s + 2)
	for i in t.size():
		t[i] = 0
	for i in s:
		var ai := int(a[i])
		# 行 1：t += a[i] * b
		var carry := 0
		for j in s:
			var sum := int(t[i + j]) + ai * int(b[j]) + carry
			t[i + j] = sum & 0xFFFF
			carry = sum >> 16
		var idx := i + s
		while true:
			var sum2 := int(t[idx]) + carry
			t[idx] = sum2 & 0xFFFF
			carry = sum2 >> 16
			idx += 1
			if carry == 0:
				break
		# 行 2：t += m * n，m 使 t[i] 归零。
		var m := (int(t[i]) * n_prime) & 0xFFFF
		carry = 0
		for j in s:
			var sum3 := int(t[i + j]) + m * int(n[j]) + carry
			t[i + j] = sum3 & 0xFFFF
			carry = sum3 >> 16
		idx = i + s
		while true:
			var sum4 := int(t[idx]) + carry
			t[idx] = sum4 & 0xFFFF
			carry = sum4 >> 16
			idx += 1
			if carry == 0:
				break
	# 结果取 t >> s 个 limb（s+1 宽），条件减 n。
	var r: Array = []
	r.resize(s + 1)
	for i in s + 1:
		r[i] = t[s + i]
	var n_ext := n.duplicate()
	n_ext.append(0)
	if _cmp(r, n_ext) >= 0:
		r = _sub(r, n_ext)
	# 结果固定 s 个 limb（不足补零），供下一轮 Montgomery 输入直接使用。
	r.resize(s)
	return r


## RSA 公钥模幂 sig^e mod n（Montgomery 域），返回 s limb。
static func _modpow(sig: Array, key: Dictionary) -> Array:
	var n: Array = key.n
	var s: int = key.s
	var n_prime: int = key.n_prime
	var r2: Array = key.r2
	var base := _mont_mul(sig, r2, n, n_prime, s)
	var one: Array = []
	one.resize(s)
	for i in s:
		one[i] = 0
	one[0] = 1
	var e: int = key.e
	var x: Array = []
	var started := false
	var bit_idx := 62
	while bit_idx >= 0:
		var bit := (e >> bit_idx) & 1
		if bit != 0 or started:
			if started:
				x = _mont_mul(x, x, n, n_prime, s)
			if bit != 0:
				x = base if not started else _mont_mul(x, base, n, n_prime, s)
			started = true
		bit_idx -= 1
	if not started:
		# e 至少为 3，理论不可达；防御性返回 0。
		var zero: Array = []
		zero.resize(s)
		for i in s:
			zero[i] = 0
		_trim(zero)
		return zero
	return _mont_mul(x, one, n, n_prime, s)


# ============================================================
# EM 构造
# ============================================================

static func _sha256(data: PackedByteArray) -> PackedByteArray:
	var ctx := HashingContext.new()
	ctx.start(HashingContext.HASH_SHA256)
	if data.size() > 0:
		ctx.update(data)
	return ctx.finish()


## 期望 EM：00 01 FF^(k-3-51) 00 || DigestInfo || digest。k 不足返回空。
static func _build_em(payload: PackedByteArray, k: int) -> PackedByteArray:
	var ps_len := k - 3 - _T_LEN
	if ps_len < 8:
		return PackedByteArray()
	var digest := _sha256(payload)
	var out := PackedByteArray()
	out.resize(k)
	out[0] = 0x00
	out[1] = 0x01
	for i in ps_len:
		out[2 + i] = 0xFF
	out[2 + ps_len] = 0x00
	var di := _hex_bytes(_DIGEST_INFO_HEX)
	for i in di.size():
		out[3 + ps_len + i] = di[i]
	for i in digest.size():
		out[3 + ps_len + di.size() + i] = digest[i]
	return out


static func _hex_bytes(hex: String) -> PackedByteArray:
	var out := PackedByteArray()
	out.resize(hex.length() / 2)
	for i in out.size():
		out[i] = hex.substr(i * 2, 2).hex_to_int()
	return out
