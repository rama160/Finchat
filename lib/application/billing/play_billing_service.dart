import 'dart:async';
import 'dart:convert';
import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:in_app_purchase/in_app_purchase.dart';
import 'package:in_app_purchase_android/in_app_purchase_android.dart';
import 'package:in_app_purchase_android/billing_client_wrappers.dart';
import '../../core/release/play_release_config.dart';
import '../../core/errors/input_failure_message.dart';
import '../auth/google_sign_in_coordinator.dart';
import '../session/session_manager.dart';
import 'plan_catalog.dart';
import '../../domain/billing/subscription_models.dart';

/// Never trust client purchase status to unlock AI. Each token is verified by
/// the backend against Google Play and bound to the signed-in Google account.
class PlayBillingService extends ChangeNotifier {
  PlayBillingService({InAppPurchase? store, http.Client? client, FlutterSecureStorage? storage})
    : store = store ?? InAppPurchase.instance, client = client ?? http.Client(), storage = storage ?? const FlutterSecureStorage();
  static PlayBillingService? _instance;
  static PlayBillingService get instance => _instance ??= PlayBillingService();
  static VerifiedEntitlement? get currentEntitlement => _instance?.entitlement;
  final InAppPurchase store;
  final http.Client client;
  final FlutterSecureStorage storage;
  StreamSubscription<List<PurchaseDetails>>? _listener;
  List<ProductDetails> products = [];
  VerifiedEntitlement? entitlement;
  bool available = false, pending = false;
  String? message;
  String? _token;
  int _purchaseGeneration = 0;
  static const _tokenKey = 'spenva.play.purchase_token';

  Future<void> initialize() async {
    if (!PlayReleaseConfig.isPlay || _listener != null) return;
    _listener = store.purchaseStream.listen((purchases) { unawaited(_handle(purchases)); }, onError: (_) {
      pending = false; message = 'Google Play belum dapat memproses langganan.'; notifyListeners();
    });
    await loadProducts();
  }
  Future<void> loadProducts() async {
    if (!PlayReleaseConfig.isPlay) { message = 'Langganan Google Play tersedia pada versi Play Store.'; return; }
    try {
      available = await store.isAvailable();
      if (available) {
        final result = await store.queryProductDetails(planCatalog.expand((p) => [p.productId, p.yearlyProductId]).whereType<String>().toSet());
        products = result.productDetails;
        message = result.error != null || result.notFoundIDs.isNotEmpty ? 'Sebagian paket belum tersedia di Google Play.' : null;
      } else { products = []; message = 'Google Play belum tersedia. Semua fungsi Free tetap dapat digunakan.'; }
    } catch (_) { products = []; message = 'Paket belum dapat dimuat. Coba lagi nanti.'; }
    notifyListeners();
  }
  // Select the exact Play base plan or authorized offer, not the first matching SKU.
  static SubscriptionOfferDetailsWrapper? selectedOffer(ProductDetails product) {
    if (product is! GooglePlayProductDetails) return null;
    final entries = product.productDetails.subscriptionOfferDetails;
    final index = product.subscriptionIndex;
    if (entries == null || index == null || index < 0 || index >= entries.length) return null;
    return entries[index];
  }

  static String? _offerId(SubscriptionOfferDetailsWrapper details) {
    final id = details.offerId;
    return id == null || id.isEmpty ? null : id;
  }

  static String basePlanIdFor(String productId) => productId == 'finchat_pro_monthly'
      ? 'monthly-auto' : productId.endsWith('_yearly') ? 'yearly' : 'monthly';

  ProductDetails? product(String id, {String? offerId}) {
    final cycle = basePlanIdFor(id);
    return products.where((p) {
      final details = selectedOffer(p);
      return p.id == id && details != null &&
          details.basePlanId == cycle && _offerId(details) == offerId &&
          details.offerIdToken.isNotEmpty;
    }).firstOrNull;
  }

  static String? allowedOffer(Map<String, dynamic>? state, String productId) {
    final value = state?['discountOffer'];
    if (value is! Map<String, dynamic> || value['productId'] != productId) return null;
    final expires = DateTime.tryParse(value['expiresAt']?.toString() ?? '');
    final id = value['offerId'];
    return id is String && id.isNotEmpty && expires != null &&
        expires.isAfter(DateTime.now()) ? id : null;
  }

  static String offerTerms(ProductDetails product) {
    final phases = selectedOffer(product)?.pricingPhases;
    if (phases == null || phases.isEmpty) return '';
    String period(String iso) {
      final match = RegExp(r'^P(\d+)([DWMY])$').firstMatch(iso);
      if (match == null) return iso;
      final unit = switch (match.group(2)) {
        'D' => 'hari', 'W' => 'minggu', 'M' => 'bulan', _ => 'tahun',
      };
      return '${match.group(1)} $unit';
    }
    return phases.asMap().entries.map((entry) {
      final p = entry.value;
      final label = '${p.formattedPrice} / ${period(p.billingPeriod)}';
      if (entry.key == phases.length - 1) return 'Selanjutnya: $label, diperpanjang otomatis sampai dibatalkan.';
      return '$label selama ${p.billingCycleCount > 0 ? p.billingCycleCount : 1} periode.';
    }).join('\n');
  }

  Future<Map<String, String>> _headers({bool backgroundOnly = false}) async {
    final token = backgroundOnly ? GoogleSignInCoordinator.instance.cachedIdToken : await GoogleSignInCoordinator.instance.currentIdToken();
    if (token == null) throw const UserFacingException('Masuk dengan Google untuk menghubungkan kuota dan langganan ke akun.');
    return {'Authorization': 'Bearer $token', 'Content-Type': 'application/json'};
  }
  Future<String> accountId({bool backgroundOnly = false}) async {
    final token = backgroundOnly ? GoogleSignInCoordinator.instance.cachedIdToken : await GoogleSignInCoordinator.instance.currentIdToken();
    if (token == null) throw StateError('Masuk dengan Google sebelum berlangganan.');
    return _accountFromToken(token);
  }
  static String _accountFromToken(String token) {
    final claims = jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(token.split('.')[1])))) as Map<String, dynamic>;
    final subject = claims['sub'];
    if (subject is! String || subject.isEmpty) throw StateError('Sesi Google belum tersedia.');
    // This hash is only an account-binding identifier. The backend independently
    // validates the signature, issuer, audience and expiry of the same token.
    return sha256.convert(utf8.encode(subject)).toString();
  }
  Future<VerifiedEntitlement?> verifySavedPurchase() async {
    entitlement = null;
    if (!PlayReleaseConfig.billingConfigured) return null;
    try { await quotaRequest('state'); } catch (_) { entitlement = null; }
    return entitlement;
  }
  Future<VerifiedEntitlement?> _verify(String token) async {
    final response = await client.post(Uri.parse('${PlayReleaseConfig.backend}/v1/purchases/verify'),
      headers: await _headers(), body: jsonEncode({'purchaseToken': token})).timeout(const Duration(seconds: 25));
    if (response.statusCode != 200) {
      const known = {'billing_not_configured','billing_authorization_unavailable',
        'purchase_verification_failed','purchase_acknowledgement_failed',
        'invalid_product_or_expiry','account_mismatch','subscription_inactive',
        'billing_anchor_missing','service_unavailable','authentication_required','invalid_identity'};
      String code = 'verification_failed';
      try {
        final value = jsonDecode(response.body);
        if (value is Map && known.contains(value['error'])) code = value['error'] as String;
      } catch (_) { /* Keep generic error. */ }
      throw StateError('Verifikasi Google Play belum berhasil (${response.statusCode}: $code).');
    }
    return VerifiedEntitlement.fromServer(jsonDecode(response.body) as Map<String, dynamic>, await accountId());
  }
  Future<Map<String, dynamic>> quotaRequest(String action, {String? resource, String? operationId, bool? success, String? event, int? count, bool backgroundOnly = false}) async {
    final generation = _purchaseGeneration;
    if (!PlayReleaseConfig.billingConfigured) throw const UserFacingException('Layanan kuota belum diaktifkan. Pencatatan teks tetap tersedia.');
    final token = await purchaseToken;
    final authHeaders = await _headers(backgroundOnly: backgroundOnly);
    final response = await client.post(Uri.parse('${PlayReleaseConfig.backend}/v1/quota/$action'),
      headers: {...authHeaders, if (token != null) 'X-Play-Purchase-Token': token},
      body: jsonEncode({if (resource != null) 'resource': resource, if (operationId != null) 'operationId': operationId, if (success != null) 'success': success, if (event != null) 'event': event, if (count != null) 'count': count})).timeout(const Duration(seconds: 20));
    if (response.statusCode == 429) throw UserFacingException('Kuota ${resource == 'ocr' ? 'Scan' : resource == 'voice' ? 'Voice' : resource == 'pdf' ? 'PDF' : 'fitur'} bulan ini telah digunakan. Lihat Paket Spenva untuk pilihan upgrade. Pencatatan teks tetap tersedia.');
    if (response.statusCode != 200) throw const UserFacingException('Kuota belum dapat diverifikasi. Coba lagi; pencatatan teks tetap tersedia.');
    final data = jsonDecode(response.body) as Map<String, dynamic>;
    if (action == 'state') {
      if (generation != _purchaseGeneration) throw const UserFacingException('Sesi akun berubah. Perbarui pemakaian setelah masuk kembali.');
      final value = data['entitlement'];
      entitlement = value is Map<String, dynamic> ? VerifiedEntitlement.fromServer(value, _accountFromToken(authHeaders['Authorization']!.substring(7))) : null;
    }
    return data;
  }
  Future<bool> hasFeature(String feature, {bool backgroundOnly = false}) async {
    if (!PlayReleaseConfig.isPlay) return true;
    try {
      final state = await quotaRequest('state', backgroundOnly: backgroundOnly);
      final tier = SubscriptionTier.values.where((t) => t.name == state['tier']).firstOrNull ?? SubscriptionTier.free;
      final offer = offerFor(tier);
      return switch (feature) { 'automaticBackup' => offer.automaticBackup, 'advanced' => offer.advanced, _ => false };
    } catch (_) { return false; }
  }

  Future<void> buy(ProductDetails product, {String? offerId}) async {
    if (!PlayReleaseConfig.billingConfigured) throw StateError('Paket belum dibuka untuk pembelian.');
    if (pending) return;
    // Prevent purchasing a second simultaneous subscription. Google Play's
    // management page handles cancellation; switch after the old plan expires.
    final generation = _purchaseGeneration;
    final state = await quotaRequest('state');
    final current = entitlement;
    if (current != null && current.active) throw StateError(current.complimentary ? 'Akses hadiah masih aktif. Anda tidak perlu membeli langganan.' : 'Anda sudah berlangganan. Kelola paket di Google Play sebelum mengganti paket.');
    if (offerId != null && allowedOffer(state, product.id) != offerId) throw StateError('Penawaran sudah tidak tersedia untuk akun ini.');
    final selected = selectedOffer(product);
    if (selected == null || _offerId(selected) != offerId || selected.offerIdToken.isEmpty || selected.basePlanId != basePlanIdFor(product.id)) throw StateError('Penawaran tidak valid. Muat ulang paket.');
    final identity = await accountId();
    if (generation != _purchaseGeneration) throw StateError('Akun berubah. Silakan ulangi pembelian.');
    pending = true; message = null; notifyListeners();
    try {
      final started = await store.buyNonConsumable(purchaseParam: GooglePlayPurchaseParam(productDetails: product, applicationUserName: identity, offerToken: selected.offerIdToken));
      if (!started) pending = false;
    } catch (_) { pending = false; rethrow; }
    finally { notifyListeners(); }
  }
  Future<void> restore() async {
    if (!PlayReleaseConfig.billingConfigured) { message = 'Pemulihan paket tersedia setelah layanan langganan diaktifkan.'; notifyListeners(); return; }
    await store.restorePurchases(applicationUserName: await accountId());
  }
  Future<void> _handle(List<PurchaseDetails> purchases) async {
    for (final purchase in purchases) {
      if (purchase.status == PurchaseStatus.pending) { pending = true; notifyListeners(); continue; }
      pending = false;
      if (purchase.status == PurchaseStatus.purchased || purchase.status == PurchaseStatus.restored) {
        try {
          final generation = _purchaseGeneration;
          final verified = await _verify(purchase.verificationData.serverVerificationData);
          if (generation != _purchaseGeneration) continue;
          if (verified == null) { message = 'Langganan belum aktif atau tidak sesuai dengan akun ini.'; continue; }
          _token = purchase.verificationData.serverVerificationData;
          await storage.write(key: _tokenKey, value: _token);
          entitlement = verified;
          // The server acknowledges only verified purchases; this completes
          // the plugin transaction. Never acknowledge on a verification error.
          // Acknowledgement is performed by the verification server, not twice by the client.
          message = 'Paket ${offerFor(verified.tier).displayName} aktif hingga ${verified.expiresAt.toLocal().day}/${verified.expiresAt.toLocal().month}/${verified.expiresAt.toLocal().year}.';
        } catch (error) { message = error is StateError && error.message.toString().startsWith('Verifikasi Google Play belum berhasil') ? '${error.message} Tekan Pulihkan pembelian.' : 'Verifikasi belum selesai. Pulihkan pembelian setelah koneksi kembali; akses lokal tetap tersedia.'; }
      } else if (purchase.status == PurchaseStatus.error) { message = 'Pembelian belum berhasil. Tidak ada paket yang dibuka.'; }
      notifyListeners();
    }
  }
  Future<String?> get purchaseToken async => _token ??= await storage.read(key: _tokenKey);
  Future<void> clearLocalPurchase() async { _purchaseGeneration++; _token = null; entitlement = null; message = null; await storage.delete(key: _tokenKey); }
  Future<void> reportAnswer({required String reason, String? question, String? answer}) async {
    if (!PlayReleaseConfig.billingConfigured) throw StateError('Layanan laporan belum diaktifkan pada build persiapan ini.');
    final response = await client.post(Uri.parse('${PlayReleaseConfig.backend}/v1/feedback'), headers: await _headers(),
      body: jsonEncode({'reason': reason, if (question != null) 'question': question, if (answer != null) 'answer': answer})).timeout(const Duration(seconds: 20));
    if (response.statusCode != 201) throw StateError('Laporan belum terkirim. Coba lagi nanti.');
  }
  Future<void> deleteServerData() async {
    if (!PlayReleaseConfig.billingConfigured) return;
    final response = await client.post(Uri.parse('${PlayReleaseConfig.backend}/v1/delete-self'), headers: await _headers()).timeout(const Duration(seconds: 20));
    if (response.statusCode != 200) throw StateError('Penghapusan data server belum berhasil. Data lokal belum dihapus.');
  }
  @override
  void dispose() { _listener?.cancel(); client.close(); super.dispose(); }
}

/// Clear only the device cache. Server association and monthly quota survive logout.
Future<void> logoutWithBilling(SessionManager manager, {PlayBillingService? billing}) async {
  if (PlayReleaseConfig.isPlay) {
    try { await (billing ?? PlayBillingService.instance).clearLocalPurchase(); }
    catch (_) { /* Sign-out still completes if secure storage is unavailable. */ }
  }
  await manager.logout();
}
