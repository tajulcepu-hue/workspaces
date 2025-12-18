const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const { Boom } = require('@hapi/boom');
const axios = require('axios');
const pino = require('pino');
const express = require('express');
const bodyParser = require('body-parser');

// --- KONFIGURASI ---
// Ganti URL ini dengan URL Apps Script TERBARU Anda (yang ada /exec di belakangnya)
const GAS_URL = 'https://script.google.com/macros/s/AKfycbxKvxv1CONcGvrhEnybzzzmXF0NPjlMKmhbBrsp0OC3fx1R5xuY24E2Hc0ER1dpMOuE/exec';
const NOMOR_BOT = '62895338386258';
const PORT = 3000;

const app = express();
app.use(bodyParser.json());
let sock;

async function connectToWhatsApp() {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');
    const { version } = await fetchLatestBaileysVersion();

    sock = makeWASocket({
        auth: state,
        version,
        printQRInTerminal: false,
        logger: pino({ level: "silent" }),
        browser: ["Ubuntu", "Chrome", "20.0.04"]
    });

    // Logika Pairing Code
    if (!sock.authState.creds.registered) {
        setTimeout(async () => {
            try {
                const code = await sock.requestPairingCode(NOMOR_BOT);
                console.log(`\n🔴 KODE PAIRING: ${code}\n`);
            } catch (err) {
                console.log('Gagal request pairing code', err);
            }
        }, 4000);
    }

    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect } = update;
        if (connection === 'close') {
            const shouldReconnect = (lastDisconnect.error instanceof Boom) ?
                lastDisconnect.error.output.statusCode !== DisconnectReason.loggedOut : true;
            if (shouldReconnect) connectToWhatsApp();
        } else if (connection === 'open') {
            console.log('✅ Bot Terhubung ke WhatsApp!');
            console.log(`🚀 Server Notifikasi siap di Port ${PORT}`);
        }
    });

    sock.ev.on('messages.upsert', async m => {
        const msg = m.messages[0];
        if (!msg.message || msg.key.fromMe) return;
       
        const type = Object.keys(msg.message)[0];
        const text = type === 'conversation' ? msg.message.conversation :
                     type === 'extendedTextMessage' ? msg.message.extendedTextMessage.text : '';

        if (!text) return;
        const sender = msg.key.remoteJid;
        const command = text.toLowerCase().trim();

        // 1. Menu Utama
        if (["halo", "p", "menu", "hi", "bot"].includes(command)) {
            const welcome = `Halo, Saya bot pintar Jasa Persewaan Kopma UNY, beri tahu apa yang bisa saya bantu! 😊\n\n` +
                            '📍 *Link Informasi Order:*\n' +
                            'bit.ly/InformasiProdukJasa\n' +
                            '📝 *Link G Form Pemesanan:*\n' +
                            'bit.ly/PemesananPersewaan\n' +
                            '💰 *Link Pricelist:*\n' +
                            'bit.ly/PricelistPersewaan\n\n' +
                            `- Ketik *"Info Produk"* untuk melihat daftar barang.\n` +
                            '- Ketik *"Cek [Barang]"* untuk melihat ketersediaan barang.\n' +
                            '- Ketik *Harga [Barang]* untuk melihat harga barang.\n' +
                            '- Ketik *Pembayaran [Kode Pesan]* untuk membuat nota pemesanan.\n\n' +
                            '*Admin akan menginformasikan jika pesanan sudah terkonfirmasi setelah pengisian pesanan*';
            await sock.sendMessage(sender, { text: welcome });
        }

        // 2. INFO PRODUK
        else if (command === 'info produk') {
            const info = `📋 *Produk Jasa Persewaan Kopma UNY:*\n` +
                         `- Canon DSLR 1200D\n` +
                         `- Canon DSLR 1500D\n` +
                         `- Proyektor\n` +
                         `- Sound\n` +
                         `- Screen\n\n` +
                         `Ketik *"Cek [Nama Barang]"* untuk cek ketersediaan stok.\n` +
                         `Contoh: _Cek Proyektor_`;
            await sock.sendMessage(sender, { text: info });
        }

        // 3. Cek Stok (Ke Apps Script)
        else if (command.startsWith('cek ') && !command.startsWith('cek harga')) {
            const keyword = text.substring(4).trim();
            await sock.sendMessage(sender, { text: '🔍 Mengecek stok...' });
            try {
                const res = await axios.get(`${GAS_URL}?action=cek_stok&keyword=${encodeURIComponent(keyword)}`);
                await sock.sendMessage(sender, { text: res.data.reply });
            } catch (e) { await sock.sendMessage(sender, { text: '❌ Gagal cek stok.' }); }
        }
        // 3. Cek Invoice (Ke Apps Script)
        else if (command.startsWith('pembayaran ')) {
            const keyword = text.substring(10).trim();
            await sock.sendMessage(sender, { text: '⏳ Membuat invoice...' });
            try {
                const res = await axios.get(`${GAS_URL}?action=cek_invoice&keyword=${encodeURIComponent(keyword)}`);
                if (res.data.found) {
                    await sock.sendMessage(sender, { image: { url: res.data.image }, caption: res.data.text });
                } else {
                    await sock.sendMessage(sender, { text: '❌ Data tidak ditemukan.' });
                }
            } catch (e) { await sock.sendMessage(sender, { text: '❌ Gagal proses invoice.' }); }
        }
       
        // 4. Cek Daftar Harga (Contoh: "Harga Canon") - FITUR BARU
        else if (command.startsWith('harga ')) {
            const keyword = text.substring(6).trim();
            await sock.sendMessage(sender, { text: '💰 Mengecek daftar harga...' });
            try {
                const res = await axios.get(`${GAS_URL}?action=cek_daftar_harga&keyword=${encodeURIComponent(keyword)}`);
                await sock.sendMessage(sender, { text: res.data.reply });
            } catch (e) { await sock.sendMessage(sender, { text: '❌ Gagal ambil harga.' }); }
        }
    });
}

// 🔥 ENDPOINT UNTUK MENERIMA DATA DARI GOOGLE SHEETS
app.post('/kirim-pesan', async (req, res) => {
    try {
        const { nomor, pesan } = req.body;
        if (!nomor || !pesan) return res.status(400).json({ status: 'error', message: 'Data kurang' });

        // Format nomor HP jadi 62...
        let formatted = nomor.toString().replace(/\D/g, '');
        if (formatted.startsWith('0')) formatted = '62' + formatted.slice(1);
        if (!formatted.endsWith('@s.whatsapp.net')) formatted += '@s.whatsapp.net';

        if (sock) {
            await sock.sendMessage(formatted, { text: pesan });
            console.log(`✅ Notifikasi sukses terkirim ke ${formatted}`);
            res.json({ status: 'success' });
        } else {
            res.status(500).json({ status: 'error', message: 'Bot belum siap' });
        }
    } catch (e) {
        console.error(e);
        res.status(500).json({ status: 'error' });
    }
});

app.listen(PORT, () => connectToWhatsApp());