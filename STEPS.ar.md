# خطوات تطبيق الترخيص على MADE IN AI

> **ملاحظة:** اتفاقية الاستخدام وملف الترخيص نموذج جاهز وليسا استشارة قانونية. راجعها، ويفضّل عرضها على محامٍ قبل أي صفقة بيع أو ترخيص تجاري.

المستودع يبقى **عاماً**، والكود فيه يكون «مصدر متاح للاطّلاع فقط» وجميع الحقوق محفوظة.

## 1. طبّق ملف التعديلات

من داخل مجلد المشروع، وبعد تطبيق تعديلات المراجعة السابقة (فرع `fixes/review`) إن لم تكن طبّقتها:

```
git checkout -b proprietary-license
git am source-repo-license.patch
```

يضيف هذا الـcommit الملفات: `LICENSE` (إشعار «مصدر متاح للاطّلاع» بالعربي ثم الإنجليزي)، و`EULA.md` (اتفاقية المستخدم النهائي)، و`build/license.txt` (نص الاتفاقية الذي يعرضه مثبّت NSIS)، ويحدّث قسم «الحقوق» في `README.md` و`README.ar.md`، ويضيف خيار `nsis.license` في `package.json`. ويبقى حقل `license` في `package.json` على `"UNLICENSED"`.

## 2. عبّئ البيانات الناقصة

اسم المالك معبّأ في `LICENSE` و`EULA.md` و`build/license.txt`: بدر العنزي في النص العربي وBadr Alanzi في النص الإنجليزي. للتواصل وطلبات الترخيص: عبر حساب X @B5d2z (https://x.com/B5d2z). إذا احتجت تعديل هذه البيانات لاحقاً فاحفظ التعديل:

```
git commit -am "Fill in license holder details"
```

## 3. ارفع التعديلات

```
git checkout main
git merge proprietary-license
git push origin main
```

(إذا كنت ترفع فرع `fixes/review` بشكل منفصل، ادمج هذا الفرع فيه أولاً لأنه مبني عليه.)

## 4. انشر Release مع ملف التثبيت

1. ابنِ ملف التثبيت كما تفعل عادةً (مثلاً `tools/build-installer.ps1` على Windows).
2. في صفحة المستودع على GitHub افتح **Releases** ثم **Draft a new release**.
3. أنشئ tag جديداً مثل `v0.8.0` يطابق رقم الإصدار في `package.json`. مسار GitHub Actions يبني المثبّت وينشر Release بالملاحظات الثنائية اللغة.
4. أرفق ملف التثبيت (`.exe`) في خانة المرفقات، ثم اضغط **Publish release**.

## 5. (اختياري) وصف المستودع

من صفحة المستودع اضغط أيقونة الترس بجانب **About**، واكتب في الوصف مثلاً:
`Source-available, all rights reserved — MADE IN AI`

## تنبيه مهم بخصوص المثبّت

المثبّت الرسمي للمشروع (`MADE-IN-AI-Setup-*.exe` المبني بـ `tools/build-installer.ps1`) مثبّت مخصص مكتوب بلغة C#، وليس مثبّت NSIS الخاص بـ electron-builder. لذلك:

- خيار `nsis.license` يعرض شاشة الاتفاقية فقط إذا بنيت مثبّتاً عبر `npm run dist` (electron-builder / NSIS).
- المثبّت المخصص **لا يعرض شاشة الاتفاقية حالياً**، ويحتاج إضافة خانة «أوافق على اتفاقية الاستخدام» في `tools/Setup.cs` إذا أردت ذلك.
- كما أن المثبّت المخصص يضم نسخة كاملة من الكود المصدري (`git archive`) ويثبّتها على جهاز المستخدم، ومعها ملفات `LICENSE` و`EULA.md`.
