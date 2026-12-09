# BPAG Launcher

แอพเดสก์ท็อป Game Launcher สำหรับ Windows สร้างด้วย Electron พร้อมตัวจัดการ **LarpCity** (`bin\larp.exe`) ภายในตัวรันเชอร์

## วิธีดาวน์โหลดไปใช้งาน (สำหรับผู้ใช้ทั่วไป)
1. ไปที่หน้า **[Releases](https://github.com/fgvur25-creator/bpag-launcher/releases)** ด้านขวา แล้วดาวน์โหลดไฟล์ **`BPAG-Launcher-win-x64.zip`** เวอร์ชันล่าสุด
2. แตกไฟล์ `.zip` ออกมาทั้งโฟลเดอร์ (ไม่ต้องติดตั้ง Node.js)
3. ดับเบิลคลิก **`BPAG Launcher.exe`** เพื่อเปิดรันเชอร์ (เปิดครั้งแรกจะสร้างทางลัดบน Desktop และค้นหาใน Windows Search ให้อัตโนมัติ)
4. กด **"เลือกโฟลเดอร์เกม..."** เพื่อเลือกโฟลเดอร์ที่มีไฟล์ `game_scarlett_master.exe` แล้วกด **PLAY** ได้ทันที

## ฟีเจอร์หลัก
- **ดาวน์โหลดและอัปเดต LarpCity จาก GitHub แบบเรียลไทม์ (`larpcity/larp/releases`)**:
  - แยกหมวดหมู่ตามการ์ดจอ **NVIDIA**, **AMD**, และ **Intel Arc** (รองรับทั้ง **FULL** และ **UPDATE** โดยเก็บรักษาเซฟ `data\` และ Shader Cache `cache\` เดิมไว้)
  - ตรวจจับเวอร์ชันใหม่จาก GitHub อัตโนมัติแบบเรียลไทม์ (`Live`) พร้อมปุ่ม **`เปิดที่อยู่ไฟล์ (ติดตั้งแล้ว)`**
- **ตั้งค่า LarpCity และปุ่มควบคุมครบชุดในแอพ**:
  - เลือก Console (`Xbox Series X` / `Xbox Series S`), Frame Rate (`60` / `40` / `30 FPS`), `Stream Budget`, `Card Budget`, `--lang`
  - แก้ไข `controls.ini` (โปรไฟล์ `classic` / `modern` และคีย์ลัดทั้งหมด) ได้โดยตรงจากแท็บ **ปุ่มควบคุม**
  - รองรับตั้งค่า `NVIDIA Shader Heap 2048 MB` พร้อมขอสิทธิ์ Administrator (UAC) อัตโนมัติเมื่อจำเป็น
- **Discord Rich Presence**: แสดงสถานะบน Discord อัตโนมัติเมื่อเปิดรันเชอร์

## คำสั่งสำหรับนักพัฒนา
```powershell
npm install         # ติดตั้ง Electron สำหรับรันจากซอร์สโค้ด
npm start           # เปิดแอพ BPAG Launcher
npm run build:exe   # สร้างไฟล์ BPAG Launcher.exe พร้อมไอคอน
npm run build:zip   # แพ็กเป็นไฟล์ .zip สำหรับแจกจ่าย (dist\BPAG-Launcher-win-x64.zip)
npm test            # รันชุดทดสอบอัตโนมัติ (node --test)
```
