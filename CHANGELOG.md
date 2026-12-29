# سجل التغييرات / Changelog

## 1.0.0

### العربية

- تخصيص الانتباه والتطبيع والمواضع وحجم الشبكة الأمامية والترميز، مع تقدير الذاكرة.
- استعادة نقاط الحفظ مع حالة التدريب وإمكانية التراجع. قد تفتقد النقاط القديمة حالة التوليد العشوائي.
- فصل المستندات قبل التقطيع، وإخفاء مدخلات المستخدم في التدريب الموجّه وتقييم التفضيلات على بيانات مستقلة.
- إدارة طلبات MCP المتزامنة وإكمال خطوة الاختبار بعد إجابة فعلية من النموذج أو مشروع RAG.

### English

- Configure attention, normalization, position encoding, feed-forward size and tokenization with memory estimates.
- Restore training state with a checkpoint and undo the restore. Older snapshots may lack RNG state.
- Split documents before chunking, mask prompts in supervised training and evaluate preferences on held-out data.
- Queue concurrent MCP actions and track successful model and RAG replies in Getting Started.

## 0.9.5

### العربية

- ربط مساعدك بالتطبيق عبر MCP مع موافقة لكل إجراء.
- استعادة تحديد البيانات السابقة ومراجعة حالة التحقق.
- تتطلب واجهة التوليد المحلية رمز جلسة من صفحة النشر والتصدير.

### English

- Connect an MCP assistant with per-action approval.
- Restore dataset selections and review validation status.
- Local generation requests now require a session token from Deploy & export.

## 0.9.4

### العربية

- تحسينات في الترجمة الإنجليزية.

المستخدمون الحاليون يحدّثون من **تحديثات التطبيق** في الشريط الجانبي أو من **الإعدادات ← عام**. التثبيت الجديد على ويندوز يتم عبر مثبّت الإصدار 0.9.4.

### English

- English translation improvements.

Existing users update from **App updates** in the sidebar or **Settings → General**. New Windows installs use the 0.9.4 installer.

## 0.9.3

### العربية

- توضيح في اتفاقية الاستخدام: صناعة الفيديوهات والمحتوى مسموحة.

المستخدمون الحاليون يحدّثون من **تحديثات التطبيق** في الشريط الجانبي أو من **الإعدادات ← عام**. التثبيت الجديد على ويندوز يتم عبر مثبّت الإصدار 0.9.3.

### English

- License clarification: creating videos and content is allowed.

Existing users update from **App updates** in the sidebar or **Settings → General**. New Windows installs use the 0.9.3 installer.

## 0.9.2

### العربية

- إعادة محاولة التدريب بعد الفشل تبدأ من جديد إذا لم تُحفظ نقطة تحقق بعد.
- يمكن إضافة أسماء فئات مخصصة في محرر توصيف العناصر.
- تبويبات المشروع تعرض المحتوى أو خطوة تالية واضحة بدل الصفحة الفارغة.
- مقاييس التدريب تناسب نوع المشروع، دون قيم ناقصة أو مقاييس غير مناسبة.
- رسائل الخطأ أوضح، مع إمكانية عرض التفاصيل ونسخها عند الحاجة.
- تصدير ONNX يوضح الحزمة الاختيارية ويمكن تثبيتها عند الطلب.
- إعدادات النموذج أوضح، وطرق البناء تظهر قبل الخيارات الإضافية في المشروع الجديد.
- تحسينات في الاستقرار والأمان.

المستخدمون الحاليون يحدّثون من **تحديثات التطبيق** في الشريط الجانبي أو من **الإعدادات ← عام**. التثبيت الجديد على ويندوز يتم عبر مثبّت الإصدار 0.9.2.

### English

- Retrying a failed training run starts over when no checkpoint was saved yet.
- Annotation Studio accepts custom class names.
- Project tabs show useful content or a clear next step instead of a blank page.
- Training metrics match the project type, without missing or unrelated values.
- Error messages are clearer, with details you can expand and copy when needed.
- ONNX export explains the optional package and can install it on request.
- Model settings are easier to read, and build methods appear before optional fields in New Project.
- Stability and security improvements.

Existing users update from **App updates** in the sidebar or **Settings → General**. New Windows installs use the 0.9.2 installer.

## 0.9.1

### العربية

- عادت أدوات سطح المكتب للعمل: الدردشة المحلية مع Ollama، ومراقبة الجهاز، وإيقاف التدريب مؤقتاً، وحفظ نقاط التحقق.
- تحسينات في الاستقرار والأمان.

المستخدمون الحاليون يحدّثون من **تحديثات التطبيق** في الشريط الجانبي أو من **الإعدادات ← عام**. التثبيت الجديد على ويندوز يتم عبر مثبّت الإصدار 0.9.1.

### English

- Desktop tools work again: local chat with Ollama, device monitoring, pause training, and checkpoint save.
- Stability and security improvements.

Existing users update from **App updates** in the sidebar or **Settings → General**. New Windows installs use the 0.9.1 installer.

## 0.9.0

### العربية

- اكتشاف العناصر في الصور مع التوصيف والتدريب والاختبار والتصدير.
- تبويبات لصفحة المشروع وإعدادات النموذج مع عدد المعاملات وحجم الملفات والذاكرة التقديرية.
- عدد المعاملات التقديرية على بطاقات المشاريع، ومسار التدريب في نظرة المشروع، ومقارنة نموذجين في صفحة التقييم.
- حفظ إصدارات مجموعات البيانات، وفحص تسرب بيانات الاختبار، واستوديو توصيف المربعات.
- مختبر لتقدير المعمارية وتدريب مُرمِّز محلي، وواجهة توليد محلية على هذا الجهاز فقط.
- تعلم معزز بنمط GRPO أو PPO مع مكافآت قواعد أو نموذج مكافأة من أزواج التفضيل.
- مركز إشعارات داخل التطبيق لتوفر تحديث أو تثبيته ولاكتمال التدريب أو فشله.
- تصدير النماذج اللغوية بصيغ SafeTensors وTorchScript وONNX.
- نافذة «ما الجديد؟» أوضح مع رقم الإصدار والتمرير وزر إغلاق.

المستخدمون الحاليون يحدّثون من **تحديثات التطبيق** في الشريط الجانبي أو من **الإعدادات ← عام**. التثبيت الجديد على ويندوز يتم عبر مثبّت الإصدار 0.9.0.

### English

- Object detection in images, with annotation, training, testing, and export.
- Project tabs and model settings with parameter counts, file size, and estimated memory.
- Estimated parameter counts on project cards, a training pipeline on the project overview, and a two-model comparison on Evaluation.
- Dataset versions, a test-leakage check, and a bounding-box annotation studio.
- A lab for architecture estimates and local tokenizer training, plus a generation API that stays on this computer.
- Reinforcement learning with GRPO or PPO, using rule rewards or a reward model from preference pairs.
- An in-app notification center for available or installed updates and for finished or failed training.
- Language-model export to SafeTensors, TorchScript, and ONNX.
- A clearer What’s new window with the version, scrolling, and a close button.

Existing users update from **App updates** in the sidebar or **Settings → General**. New Windows installs use the 0.9.0 installer.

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
- اكتمال ترجمة الواجهة الإنجليزية، وإضافة دليل استخدام عربي.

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
- Complete English interface translations and an Arabic user guide.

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
