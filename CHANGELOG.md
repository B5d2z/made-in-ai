# سجل التغييرات / Changelog

## 0.8.0

### العربية

- مسار موحّد لإنشاء مشروع جديد مع اختيار نوع المشروع: لغة أو صور أو صوت.
- إيقاف التدريب مؤقتاً واستئنافه مع استعادة المحسّن ومعدل التعلم والخطوة وسجل الرسوم.
- حفظ نقطة تحقق يدوياً، والإيقاف المبكر عند ثبات التحقق، وحفظ أفضل نموذج، والاحتفاظ بعدد محدد من نقاط التحقق.
- رسوم تدريب تفاعلية: تكبير، نطاق زمني، تمرير، تراكب تدريب/تحقق، ومخططات معدل التعلم والسرعة والموارد، مع التصدير إلى CSV أو JSON.
- معالجة نفاد الذاكرة أثناء التدريب برسالة واضحة.
- معالج بيانات يعرض تقرير التنظيف وتفاصيل المجموعة.
- مثبّت ويندوز يعرض اتفاقية الاستخدام بالعربية والإنجليزية ويتطلب الموافقة قبل التثبيت.
- ترخيص مصدر متاح للاطّلاع واتفاقية مستخدم نهائي ثنائية اللغة.
- اكتمال ترجمة الواجهة الإنجليزية، وإضافة `README.ar.md`.

المستخدمون الحاليون يحدّثون من **تحديثات التطبيق** في الشريط الجانبي أو من **الإعدادات ← عام**. التثبيت الجديد على ويندوز يتم عبر `MADE-IN-AI-Setup-0.8.0.exe`.

### English

- Unified New Project flow with a project-type picker for language, image, and audio training.
- Pause and resume training while restoring the optimizer, learning rate, step, and chart history.
- Manual checkpoint save, early stopping, best-model save, and checkpoint retention.
- Interactive training charts with zoom, range, hover, train/validation overlay, and learning-rate, speed, and resource views, plus CSV and JSON export.
- Out-of-memory handling during training with a clear error.
- Data wizard with a cleaning report and dataset details.
- Windows Setup shows the bilingual license agreement and requires acceptance before installing.
- Source-available license and bilingual end-user agreement.
- Complete English interface translations and an Arabic `README.ar.md`.

Existing users update from **App updates** in the sidebar or **Settings → General**. New Windows installs use `MADE-IN-AI-Setup-0.8.0.exe`.

## 0.7.0

### العربية

- مكتبة مركزية للبيانات وبنوك الأسئلة مع الاستيراد من Hugging Face ومحوّل بيانات بالقوالب.
- قراءة متدفقة للملفات الكبيرة دون تجميد الواجهة.
- زر «تدريب النموذج» ومراقبة مباشرة للتدريب.

### English

- A central data and question bank library with Hugging Face import and a template converter.
- Large files are streamed without freezing the interface.
- A Train model button and live training monitoring.

## 0.6.0

### العربية

- توسيع نموذج من الصفر كمشروع منفصل مع الإبقاء على الأصل، ومقارنة النتائج عبر Benchmarks.
- إعادة استخدام بيانات التدريب، والتحكم بأصوات التدريب، وتفريغ الذاكرة.

### English

- Grow a scratch model as a separate project and compare benchmarks.
- Reuse training data, control training sounds, and release memory.

## 0.5.1

### العربية

- اختيار مجلد التثبيت على ويندوز، وفتح التطبيق من اختصار سطح المكتب.

### English

- Choose the Windows installation folder and open the app from the desktop shortcut.

## 0.5.0

### العربية

- اختيار المعالج أو بطاقة NVIDIA ومراقبة استهلاك الذاكرة.
- تدريب مصنّفات الصور والصوت واختبارها من صفحة المشروع.
- تجربة نماذج الرؤية وتشغيل ملفات GGUF عبر Ollama.
- توليد أسئلة متنوعة وتنظيف البيانات قبل التدريب.

### English

- Select the processor or NVIDIA card and monitor memory usage.
- Train image and audio classifiers and test them from the project page.
- Try vision models and run GGUF files through Ollama.
- Generate varied questions and clean datasets before training.
