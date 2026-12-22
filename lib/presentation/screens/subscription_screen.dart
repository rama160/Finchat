import 'dart:async';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../application/billing/play_billing_service.dart';
import '../../application/billing/plan_catalog.dart';
import '../../core/formatting/rupiah.dart';
import '../../core/release/play_release_config.dart';
import '../../domain/billing/subscription_models.dart';
import '../../main.dart';
import 'privacy_screen.dart';

class SubscriptionScreen extends StatefulWidget {
  const SubscriptionScreen({super.key});
  @override State<SubscriptionScreen> createState() => _SubscriptionScreenState();
}
class _SubscriptionScreenState extends State<SubscriptionScreen> with WidgetsBindingObserver {
  late final PlayBillingService billing;
  bool yearly = false;
  Map<String, dynamic>? usage;
  String? quotaMessage;
  String? _usageEntitlement;
  bool _loaded = false;
  bool _loadingUsage = false, _reloadUsage = false, _refreshing = false;
  Timer? _expiryTimer;
  @override void initState() {
    super.initState(); billing = PlayBillingService.instance;
    WidgetsBinding.instance.addObserver(this);
    billing.addListener(_changed);
    billing.initialize().catchError((Object _) { if (mounted) setState(() {}); });
  }
  @override void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_loaded) { _loaded = true; _loadUsage(); }
  }
  Future<void> _loadUsage() async {
    if (!mounted) return;
    if (SessionScope.of(context).session?.authProvider != 'google') {
      setState(() => quotaMessage = 'Masuk dengan Google untuk melihat kuota akun. Fungsi lokal tetap tersedia.');
      return;
    }
    if (_loadingUsage) { _reloadUsage = true; return; }
    setState(() => _loadingUsage = true);
    try {
      final value = await billing.quotaRequest('state');
      if (mounted) {
        setState(() { usage = value; quotaMessage = null; _usageEntitlement = _entitlementKey; });
        _scheduleExpiry();
      }
    } catch (_) {
      if (mounted) setState(() { usage = null; quotaMessage = 'Status paket belum dapat diverifikasi. Coba perbarui lagi.'; });
    } finally {
      if (mounted) {
        setState(() => _loadingUsage = false);
        if (_reloadUsage) { _reloadUsage = false; unawaited(_loadUsage()); }
      }
    }
  }
  String? get _entitlementKey => billing.entitlement == null ? null : '${billing.entitlement!.tier.name}_${billing.entitlement!.expiresAt.toIso8601String()}';
  void _changed() {
    if (!mounted) return;
    if (_usageEntitlement != _entitlementKey) { _usageEntitlement = _entitlementKey; _loadUsage(); }
    setState(() {});
  }
  void _scheduleExpiry() {
    _expiryTimer?.cancel();
    final expires = billing.entitlement?.expiresAt;
    if (expires == null || billing.entitlement?.active != true || billing.entitlement?.permanentGift == true) return;
    final delay = expires.difference(DateTime.now()) + const Duration(seconds: 2);
    _expiryTimer = Timer(delay, () { if (mounted) unawaited(_loadUsage()); });
  }
  Future<void> _refresh() async {
    if (_refreshing || !mounted) return;
    setState(() => _refreshing = true);
    try { await billing.loadProducts(); if (mounted) await _loadUsage(); }
    finally { if (mounted) setState(() => _refreshing = false); }
  }
  @override void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) unawaited(_refresh());
  }
  @override void dispose() {
    _expiryTimer?.cancel(); WidgetsBinding.instance.removeObserver(this);
    billing.removeListener(_changed); super.dispose();
  }
  SubscriptionTier? get _currentTier {
    if (usage == null || quotaMessage != null) return null;
    if (_hasActiveAccess && usage!['tier'] == billing.entitlement!.tier.name) return billing.entitlement!.tier;
    return !_hasActiveAccess && usage!['tier'] == 'free' ? SubscriptionTier.free : null;
  }
  String _dateTime(DateTime value) {
    final local = value.toLocal();
    return '${local.day.toString().padLeft(2,'0')}/${local.month.toString().padLeft(2,'0')}/${local.year} ${local.hour.toString().padLeft(2,'0')}:${local.minute.toString().padLeft(2,'0')}';
  }
  bool _isCurrent(PlanOffer plan) => _currentTier == plan.tier &&
      (plan.tier == SubscriptionTier.free || billing.entitlement!.complimentary ||
       yearly == (billing.entitlement!.basePlan == 'yearly'));
  Future<void> _buy(PlanOffer plan, {String? offerId}) async {
    final session = SessionScope.of(context).session;
    if (session?.authProvider != 'google') {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Masuk dengan Google untuk menghubungkan langganan.'))); return;
    }
    final product = billing.product(plan.productIdFor(yearly)!, offerId: offerId);
    if (product == null) return;
    try { await billing.buy(product, offerId: offerId); }
    catch (error) { if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error.toString().replaceFirst('Bad state: ', '')))); }
  }
  String _price(PlanOffer plan) {
    final product = billing.product(plan.productIdFor(yearly)!);
    if (product == null) return formatRupiah(yearly ? plan.yearlyRupiah : plan.suggestedRupiah);
    return product.currencyCode == 'IDR' ? formatRupiah(product.rawPrice) : product.price;
  }
  String? _specialOffer(PlanOffer plan) => PlayBillingService.allowedOffer(usage, plan.productIdFor(yearly) ?? '');
  String _specialTerms(PlanOffer plan) {
    final id = _specialOffer(plan);
    final product = id == null ? null : billing.product(plan.productIdFor(yearly)!, offerId: id);
    return product == null ? '' : PlayBillingService.offerTerms(product);
  }
  bool get _hasActiveAccess => billing.entitlement?.active == true;
  @override Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Paket Spenva')),
    body: ListView(padding: const EdgeInsets.all(16), children: [
      const Text('Catat dengan nyaman, pilih sesuai kebutuhan.', style: TextStyle(fontSize: 22, fontWeight: FontWeight.bold)),
      const SizedBox(height: 8),
      const Text('Teks, transaksi, kategori dan laporan dasar tetap gratis. Voice, Scan dan AI memiliki kuota terpisah setiap bulan.'),
      const SizedBox(height: 12),
      SegmentedButton<bool>(segments: const [ButtonSegment(value: false, label: Text('Bulanan')), ButtonSegment(value: true, label: Text('Tahunan'))], selected: {yearly}, onSelectionChanged: (value) => setState(() => yearly = value.single)),
      Card(child: Padding(padding: const EdgeInsets.all(16), child: Column(
        crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Paket Anda saat ini', style: TextStyle(fontWeight: FontWeight.w600)),
          Text(_currentTier == null ? 'Belum terverifikasi' : 'Spenva ${offerFor(_currentTier!).displayName}',
            style: const TextStyle(fontSize: 22, fontWeight: FontWeight.bold)),
          if (_currentTier != null && _hasActiveAccess) ...[
            Text(billing.entitlement!.complimentary ? 'Hadiah Premium aktif' :
              billing.entitlement!.status == 'CANCELED' ? 'Dibatalkan — aktif sampai berakhir' :
              billing.entitlement!.status == 'GRACE_PERIOD' ? 'Aktif — masa tenggang pembayaran' :
              'Aktif · ${billing.entitlement!.basePlan == 'yearly' ? 'Tahunan' : 'Bulanan'}'),
            if (!billing.entitlement!.permanentGift)
              Text('Berlaku hingga ${_dateTime(billing.entitlement!.expiresAt)}'),
            if (!billing.entitlement!.complimentary)
              TextButton(onPressed: () => launchUrl(PlayReleaseConfig.subscriptionsUrl, mode: LaunchMode.externalApplication), child: const Text('Kelola langganan')),
          ] else if (_currentTier == SubscriptionTier.free) const Text('Gratis · tanpa langganan aktif'),
        ],
      ))),
      if (_hasActiveAccess && billing.entitlement!.complimentary) Card(child: Padding(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Hadiah Premium ${offerFor(billing.entitlement!.tier).displayName} aktif', style: const TextStyle(fontWeight: FontWeight.bold)),
        Text(billing.entitlement!.permanentGift ? 'Tanpa batas waktu, dapat dicabut oleh admin.' : 'Berlaku hingga ${billing.entitlement!.expiresAt.toLocal().toString().split(' ').first}.'),
        const Text('Rp0 • Tidak ada pembelian atau tagihan otomatis dari hadiah ini. Langganan Google Play yang sudah ada harus dikelola secara terpisah.'),
      ]))),
      if (usage != null) Card(child: Padding(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Text('Pemakaian bulan ini', style: TextStyle(fontWeight: FontWeight.bold)),
        for (final entry in {'voice':'Voice','ocr':'Scan','ai':'AI'}.entries) Text('${entry.value}: ${usage!['used'][entry.key]} / ${usage!['limits'][entry.key]}'),
        Text('Pembaruan kuota: ${DateTime.tryParse(usage!['billing_period_end']?.toString() ?? '')?.toLocal().toString().split(' ').first ?? ''}'),
      ]))),
      if (quotaMessage != null) Text(quotaMessage!),
      TextButton(onPressed: _refreshing || _loadingUsage ? null : _refresh, child: Text(_refreshing || _loadingUsage ? 'Memperbarui…' : 'Perbarui pemakaian')),
      if (!PlayReleaseConfig.billingConfigured) const Padding(padding: EdgeInsets.symmetric(vertical: 12), child: Text('Pembelian belum dibuka pada build persiapan ini. Harga adalah rencana; belum ada tagihan.')),
      for (final plan in planCatalog) Card(color: plan.tier == SubscriptionTier.pro ? const Color(0xffeeebfa) : null, child: Padding(padding: const EdgeInsets.all(18), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(plan.displayName, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.bold)),
        if (_isCurrent(plan)) const Text('Paket sedang digunakan', style: TextStyle(fontWeight: FontWeight.bold)),
        if (plan.badge.isNotEmpty) Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: Text(plan.badge, style: const TextStyle(fontWeight: FontWeight.bold, color: Color(0xff555d91)))),
        Text(plan.tier == SubscriptionTier.free ? 'Gratis' : '${_price(plan)} / ${yearly ? 'tahun' : 'bulan'}', style: const TextStyle(fontSize: 20)),
        const SizedBox(height: 8), Text(plan.description),
        Text('Voice: ${plan.voiceRequests}/bulan\nScan kamera + lampiran: ${plan.ocrRequests}/bulan\nAI: ${plan.aiRequests}/bulan'),
        Text(plan.pdfRequests == null ? 'PDF tanpa batas • Backup otomatis' : 'PDF: ${plan.pdfRequests}/bulan • Backup manual'),
        if (plan.advanced) const Text('Grafik perbandingan dan analisis periode'),
        Text(switch (plan.aiLevel) { 'advanced' => 'AI Insight dan tanya jawab lanjutan', 'standard' => 'AI Insight dan tanya jawab standar', _ => 'Trial AI' }),
        if (plan.priority) const Text('Prioritas kapasitas AI dan antrean laporan dukungan'),
        if (plan.tier != SubscriptionTier.free) ...[
          const SizedBox(height: 12),
          FilledButton(onPressed: billing.pending || _hasActiveAccess || !PlayReleaseConfig.billingConfigured || billing.product(plan.productIdFor(yearly)!) == null ? null : () => _buy(plan), child: Text(_isCurrent(plan) ? 'Paket sedang digunakan' : billing.pending ? 'Memproses…' : 'Pilih ${plan.displayName}')),
          if (!_hasActiveAccess && _specialOffer(plan) != null && _specialTerms(plan).isNotEmpty) ...[
            const SizedBox(height: 12),
            const Text('Penawaran khusus akun Anda', style: TextStyle(fontWeight: FontWeight.bold)),
            Text(_specialTerms(plan)),
            const Text('Tidak wajib membeli. Pembayaran dan pembatalan melalui Google Play.'),
            OutlinedButton(onPressed: billing.pending ? null : () { final id = _specialOffer(plan); if (id != null) _buy(plan, offerId: id); }, child: const Text('Ambil penawaran Google Play')),
          ],
        ],
      ]))),
      const Text('Harga akhir mengikuti Google Play. Paket tahunan dibayar sekaligus; kuota tetap diperbarui setiap bulan dan tidak diakumulasikan. Langganan diperpanjang otomatis sampai dibatalkan. Akses berlanjut sampai masa berlaku berakhir. Pergantian paket dilakukan setelah paket lama berakhir. AI pribadi belum tersedia sebelum konfigurasi provider yang sesuai; kuota bukan jaminan ketersediaan layanan.'),
      if (billing.message != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(billing.message!)),
      TextButton(onPressed: () async { try { await billing.restore(); await _refresh(); } catch (_) { if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Pemulihan pembelian belum berhasil.'))); } }, child: const Text('Pulihkan pembelian')),
      TextButton(onPressed: () => launchUrl(PlayReleaseConfig.subscriptionsUrl, mode: LaunchMode.externalApplication), child: const Text('Kelola atau batalkan langganan')),
      TextButton(onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const PrivacyScreen())), child: const Text('Privasi dan ketentuan')),
    ]),
  );
}
