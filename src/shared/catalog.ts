import type { LucideIcon } from 'lucide-react';
import {
  Activity, AudioLines, Blocks, BookOpen, Box, Boxes, BrainCircuit, Flame, Gauge, Gem, GraduationCap, Image, Layers, ScanSearch,
  Library, MessagesSquare, Monitor, PlusCircle, Route, Server, SlidersHorizontal, Smile, Sparkles, Waves,
  Wind, Zap,
} from 'lucide-react';
import type { Modality, Project, ProjectCategory, ProjectStatus, ProjectType, ProviderCategory } from './types';

export const BRAND = {
  name: 'MADE IN AI',
  tagline: 'Build your AI. Teach it. Own it.',
  handle: '@B5d2z',
  xUrl: 'https://x.com/B5d2z',
  year: 2026,
  version: '0.9.3',
} as const;

export type ProviderCatalogItem = {
  id: string;
  name: string;
  category: ProviderCategory;
  description: string;
  icon: LucideIcon;
  color: string;
  needsKey: boolean;
  baseUrl?: string;
  baseEditable?: boolean;
  keyLabel?: string;
  keyPlaceholder?: string;
  local?: boolean;
};

export const PROVIDER_CATEGORY_LABEL: Record<ProviderCategory, string> = {
  commercial: 'نماذج تجارية',
  cloud: 'منصات سحابية',
  local: 'تشغيل محلي',
  custom: 'مخصصة',
};

export const PROVIDER_CATALOG: ProviderCatalogItem[] = [
  {
    id: 'OpenAI', name: 'OpenAI', category: 'commercial', icon: Sparkles, color: '#8ce0c0',
    description: 'نماذج GPT للمحادثة وتوليد بيانات التدريب.',
    needsKey: true, keyLabel: 'مفتاح OpenAI API', keyPlaceholder: 'sk-...',
  },
  {
    id: 'Anthropic', name: 'Anthropic', category: 'commercial', icon: BrainCircuit, color: '#e8b79a',
    description: 'نماذج Claude للمحادثة والأسئلة العميقة وتوليد البيانات.',
    needsKey: true, keyLabel: 'مفتاح Anthropic API', keyPlaceholder: 'sk-ant-...',
  },
  {
    id: 'Google Gemini', name: 'Google Gemini', category: 'commercial', icon: Gem, color: '#8fb8ff',
    description: 'نماذج Gemini من Google للمحادثة والسياقات الطويلة.',
    needsKey: true, keyLabel: 'مفتاح Google AI Studio', keyPlaceholder: 'AIza...',
  },
  {
    id: 'xAI', name: 'xAI', category: 'commercial', icon: Zap, color: '#e4e6eb',
    description: 'نماذج Grok من xAI للمحادثة وتوليد البيانات.',
    needsKey: true, keyLabel: 'مفتاح xAI API', keyPlaceholder: 'xai-...',
  },
  {
    id: 'Mistral AI', name: 'Mistral AI', category: 'commercial', icon: Wind, color: '#ffb26b',
    description: 'نماذج Mistral المفتوحة والتجارية.',
    needsKey: true, keyLabel: 'مفتاح Mistral API', keyPlaceholder: '...',
  },
  {
    id: 'DeepSeek', name: 'DeepSeek', category: 'commercial', icon: Waves, color: '#8fa8ff',
    description: 'نماذج DeepSeek منخفضة التكلفة وقوية في الاستدلال.',
    needsKey: true, keyLabel: 'مفتاح DeepSeek API', keyPlaceholder: 'sk-...',
  },
  {
    id: 'Groq', name: 'Groq', category: 'cloud', icon: Gauge, color: '#ff9a8a',
    description: 'استدلال سريع جداً لنماذج مفتوحة شائعة.',
    needsKey: true, keyLabel: 'مفتاح Groq API', keyPlaceholder: 'gsk_...',
  },
  {
    id: 'Together AI', name: 'Together AI', category: 'cloud', icon: Layers, color: '#9dd6ff',
    description: 'استضافة نماذج مفتوحة متعددة عبر واجهة متوافقة.',
    needsKey: true, keyLabel: 'مفتاح Together AI API', keyPlaceholder: '...',
  },
  {
    id: 'Fireworks AI', name: 'Fireworks AI', category: 'cloud', icon: Flame, color: '#ff9fd0',
    description: 'استضافة سريعة لنماذج مفتوحة.',
    needsKey: true, keyLabel: 'مفتاح Fireworks API', keyPlaceholder: 'fw_...',
  },
  {
    id: 'OpenCode', name: 'OpenCode', category: 'cloud', icon: Blocks, color: '#cfccff',
    description: 'OpenCode · Chat Completions',
    needsKey: true, keyLabel: 'OpenCode API key', keyPlaceholder: 'API key',
  },
  {
    id: 'OpenRouter', name: 'OpenRouter', category: 'cloud', icon: Route, color: '#c3b5ff',
    description: 'بوابة واحدة للوصول إلى مئات النماذج من مزودين مختلفين.',
    needsKey: true, keyLabel: 'مفتاح OpenRouter API', keyPlaceholder: 'sk-or-...',
  },
  {
    id: 'Hugging Face', name: 'Hugging Face', category: 'cloud', icon: Smile, color: '#ffd66b',
    description: 'الوصول إلى نماذج الاستدلال عبر Hugging Face Router (يتطلب توكن HF).',
    needsKey: true, keyLabel: 'توكن Hugging Face', keyPlaceholder: 'hf_...',
  },
  {
    id: 'Ollama', name: 'Ollama', category: 'local', icon: Box, color: '#d7dbe4',
    description: 'تشغيل نماذج مفتوحة محلياً على جهازك عبر Ollama.',
    needsKey: false, baseUrl: 'http://localhost:11434', baseEditable: true, local: true,
  },
  {
    id: 'LM Studio', name: 'LM Studio', category: 'local', icon: Monitor, color: '#a9c7ff',
    description: 'خادم محلي متوافق مع OpenAI من تطبيق LM Studio.',
    needsKey: false, baseUrl: 'http://localhost:1234/v1', baseEditable: true, local: true,
  },
  {
    id: 'vLLM', name: 'vLLM', category: 'local', icon: Server, color: '#a8e6cf',
    description: 'خادم استدلال محلي عالي الأداء متوافق مع OpenAI.',
    needsKey: false, baseUrl: 'http://localhost:8000/v1', baseEditable: true, local: true,
  },
];

export const PROVIDER_BY_ID: Record<string, ProviderCatalogItem> = Object.fromEntries(
  PROVIDER_CATALOG.map((item) => [item.id, item]),
);


export type ProjectTypeCard = {
  id: ProjectType;
  category: ProjectCategory;
  modalities: Modality[];
  title: string;
  short: string;
  description: string;
  badge: string;
  icon: LucideIcon;
};

export const PROJECT_TYPE_CARDS: ProjectTypeCard[] = [
  {
    id: 'text_llm',
    category: 'text',
    modalities: ['text'],
    title: 'نموذج لغوي نصي',
    short: 'Text / LLM',
    description: 'بناء أو تخصيص نموذج لغوي للمحادثة والأوامر والبرمجة عبر Fine-tuning أو من الصفر أو التقطير أو RAG.',
    badge: 'LoRA · من الصفر · تقطير · RAG',
    icon: BrainCircuit,
  },
  {
    id: 'image_classification',
    category: 'image',
    modalities: ['image'],
    title: 'تصنيف الصور',
    short: 'Image Classification',
    description: 'تدريب مصنّف صور محلي بـ PyTorch باستخدام مجلد فرعي لكل فئة مع تنويع البيانات وتقييم الدقة.',
    badge: 'JPG · PNG · WEBP · BMP',
    icon: Image,
  },
  {
    id: 'audio_classification',
    category: 'audio',
    modalities: ['audio'],
    title: 'تصنيف الصوت',
    short: 'Audio Classification',
    description: 'تدريب مصنّف صوتي محلي عبر المخطط الطيفي (STFT) باستخدام مجلد فرعي لكل فئة صوتية.',
    badge: 'WAV · FLAC · OGG',
    icon: AudioLines,
  },
  {
    id: 'object_detection',
    category: 'image',
    modalities: ['image'],
    title: 'اكتشاف العناصر',
    short: 'Object Detection',
    description: 'اكتشاف عدة عناصر داخل الصورة مع مواقعها وتصنيفاتها ونسب الثقة، مع توصيف YOLO وCOCO وVOC.',
    badge: 'مربعات · mAP',
    icon: ScanSearch,
  },
];

export const PROJECT_TYPE_LABEL: Record<ProjectType, string> = {
  text_llm: 'نموذج لغوي نصي',
  image_classification: 'تصنيف الصور',
  audio_classification: 'تصنيف الصوت',
  object_detection: 'اكتشاف العناصر',
};

export function resolveProjectType(project: Pick<Project, 'projectType' | 'method'>): ProjectType {
  if (project.projectType === 'image_classification' || project.projectType === 'audio_classification' || project.projectType === 'text_llm' || project.projectType === 'object_detection') {
    return project.projectType;
  }
  if (project.method === 'image') return 'image_classification';
  if (project.method === 'audio') return 'audio_classification';
  if (project.method === 'detect') return 'object_detection';
  return 'text_llm';
}

export function projectCategoryOf(project: Pick<Project, 'projectType' | 'category' | 'method'>): ProjectCategory {
  if (project.category) return project.category;
  const pt = resolveProjectType(project);
  if (pt === 'image_classification' || pt === 'object_detection') return 'image';
  if (pt === 'audio_classification') return 'audio';
  return 'text';
}

export type MethodChoice = 'finetune' | 'scratch' | 'distill' | 'rag' | 'rl';

export type MethodCard = {
  id: MethodChoice;
  title: string;
  short: string;
  description: string;
  icon: LucideIcon;
  badge: string;
};

export const METHOD_CARDS: MethodCard[] = [
  {
    id: 'finetune', title: 'Fine-tuning', short: 'Fine-tuning / LoRA', badge: 'الأكثر شيوعاً',
    description: 'خصّص نموذجاً جاهزاً ببياناتك أو بمحادثاتك. يدعم LoRA وQLoRA والتدريب الكامل.',
    icon: SlidersHorizontal,
  },
  {
    id: 'scratch', title: 'من الصفر', short: 'التدريب من الصفر', badge: 'تعلّم وتجربة',
    description: 'ابنِ نموذج GPT صغيراً خاصاً بك على بياناتك دون الحاجة إلى نموذج أساسي.',
    icon: Boxes,
  },
  {
    id: 'distill', title: 'التقطير', short: 'Knowledge Distillation', badge: 'نموذج أصغر وأسرع',
    description: 'انقل معرفة نموذج معلّم كبير إلى نموذج طالب أصغر، محلياً أو عبر مزود API.',
    icon: GraduationCap,
  },
  {
    id: 'rag', title: 'RAG فقط', short: 'RAG على نموذج جاهز', badge: 'بدون تدريب',
    description: 'اربط نموذجاً جاهزاً بملفات معرفتك ليجيب منها مباشرة دون إعادة تدريب.',
    icon: BookOpen,
  },
  {
    id: 'rl', title: 'التعلم المعزز', short: 'GRPO / PPO', badge: 'مكافأة وتحكّم',
    description: 'حسّن نموذجاً مدرَّباً بمكافآت قواعد أو نموذج مكافأة من أزواج التفضيل، مع ضبط الابتعاد عن النموذج المرجعي.',
    icon: Gauge,
  },
];

export const METHOD_LABEL: Record<string, string> = {
  image: 'تصنيف الصور', audio: 'تصنيف الصوت', detect: 'اكتشاف العناصر',
  scratch: 'من الصفر',
  lora: 'LoRA',
  qlora: 'QLoRA',
  full: 'Full FT',
  distill: 'Distillation',
  dpo: 'DPO',
  rl: 'RL',
  none: 'RAG',
};

export const STATUS_LABEL: Record<ProjectStatus, string> = {
  draft: 'مسودة',
  queued: 'في الانتظار',
  training: 'قيد التدريب',
  ready: 'جاهز',
  failed: 'فشل',
  stopped: 'متوقف',
};

export const STATUS_TONE: Record<ProjectStatus, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  draft: 'neutral',
  queued: 'info',
  training: 'info',
  ready: 'success',
  failed: 'danger',
  stopped: 'warning',
};

export const LEARNABLE_METHODS = ['lora', 'qlora', 'full', 'scratch', 'none', 'dpo', 'rl'];

export const isLearnable = (method: string) => LEARNABLE_METHODS.includes(method);

export const QUESTION_BANK = {
  ar: [
    'عرّف بنفسك كأنك تتحدث مع شخص جديد.',
    'ما الذي تعمل عليه هذه الأيام؟',
    'كيف تبدأ يومك عادةً؟',
    'اشرح لي مجال عملك كأنني مبتدئ.',
    'ما أكثر سؤال يُطرح عليك في عملك وكيف تجيب عنه؟',
    'كيف ترد على شخص غاضب منك؟',
    'ما النصيحة التي تكررها دائماً؟',
    'صف لي أفضل يوم عمل مرّ عليك.',
    'ما الذي يزعجك في طريقة الناس في التواصل؟',
    'كيف تقنع شخصاً متردداً؟',
    'ما الكلمات أو العبارات التي تحب استخدامها؟',
    'كيف تشرح فكرة معقدة بمثال بسيط؟',
    'ماذا تفعل عندما لا تعرف الإجابة؟',
    'ما رأيك في العمل عن بُعد؟',
    'كيف تعتذر عن خطأ؟',
    'ما أهم مهارة تعلمتها وكيف؟',
    'كيف ترد على رسالة رسمية؟',
    'كيف تتحدث مع صديق قديم؟',
    'ما أكبر خطأ تعلمت منه؟',
    'كيف تنهي محادثة بلباقة؟',
  ],
  en: [
    'How would you introduce yourself to someone you just met?',
    'What are you working on these days?',
    'How do you usually start your day?',
    'How would you explain your work to a complete beginner?',
    'What question do people often ask you, and how do you answer it?',
    'What would you say to someone who is upset with you?',
    'What advice do you find yourself giving most often?',
    'What made one of your best days at work so memorable?',
    'What makes a conversation frustrating for you?',
    'How would you help a friend choose between two good options?',
    'Which words or phrases do you use a lot?',
    'Can you explain a difficult idea using an everyday example?',
    'What do you say when you are unsure of the answer?',
    'What do you like or dislike about working from home?',
    'How would you apologize for missing a deadline?',
    'What skill are you proud of learning, and how did you learn it?',
    'How would you politely decline a meeting invitation?',
    'What would you write to a friend you haven’t seen in years?',
    'What mistake changed the way you do things?',
    'How would you wrap up a conversation when you need to leave?',
  ],
};

export const DEFAULT_TRAINER_PROMPT =
  'أنت تجري مقابلة ودّية لتتعلم لهجة المستخدم وأسلوب كلامه ومعرفته. اسأل سؤالاً واحداً قصيراً في كل مرة بالعربية، ومتنوعاً (عن حياته ومجاله وآرائه وطريقة شرحه). لا تعلّق على إجابته ولا تشرح، فقط اسأل.';

export const TRAINER_TEMPLATES: Array<{ id: string; label: string; hint: string; prompt: string }> = [
  { id: 'friendly', label: 'ودّي', hint: 'مقابلة عامة لاكتشاف أسلوبك', prompt: DEFAULT_TRAINER_PROMPT },
  {
    id: 'expert', label: 'معمّق في مجالي', hint: 'أسئلة تخصصية تتدرج في الصعوبة',
    prompt: 'أنت خبير يطرح على المستخدم أسئلة تخصصية معمّقة في مجاله لتستخرج معرفته وطريقته في الشرح. ابدأ بالأساسيات ثم تدرّج للأصعب. سؤال واحد قصير في كل مرة، بلا تعليق على الإجابة.',
  },
  {
    id: 'customer', label: 'محاكاة عميل', hint: 'مواقف واقعية للتدرب على خدمة العملاء',
    prompt: 'تتقمص دور عميل حقيقي يتواصل مع المستخدم (الذي يمثل الموظف أو الخبير) بطلبات وأسئلة واقعية وبلهجة عامية بسيطة، لتتدرب إجاباته على التعامل مع العملاء. رسالة واحدة قصيرة في كل مرة، وتنوّع بين الاستفسار والشكاء والمفاوضة.',
  },
];

export const DIALECTS = ['خليجي', 'مصري', 'شامي', 'مغاربي', 'فصحى'];

export const PERSONA_TRAITS = ['ودود', 'مختصر', 'مرح', 'رسمي', 'خبير', 'صبور'];

export const DIALECT_PREVIEW: Record<string, string> = {
  خليجي: 'هلا والله! كيف أقدر أخدمك اليوم؟',
  مصري: 'أهلاً بيك! أقدر أساعدك إزاي النهارده؟',
  شامي: 'أهلين! كيف فيني ساعدك اليوم؟',
  مغاربي: 'مرحبا بيك! كيفاش نقدر نعاونك اليوم؟',
  فصحى: 'أهلاً بك! كيف يمكنني مساعدتك اليوم؟',
};

export const DEFAULT_QUESTIONS_LIMIT = 40;
export const SIDEBAR_FOOTER_NOTE = `© ${BRAND.year} MADE IN AI. جميع الحقوق محفوظة.`;

export const LIBRARY_ICONS: Record<string, LucideIcon> = {
  Projects: Library,
  Downloads: Box,
  Datasets: BookOpen,
  Exports: Activity,
  Models: Blocks,
  Chat: MessagesSquare,
  New: PlusCircle,
};


export type MediaArchCard = {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  pretrained: boolean;
  requiresTorchvision?: boolean;
};

export const IMAGE_ARCH_CARDS: MediaArchCard[] = [
  {
    id: 'tiny_cnn',
    title: 'TinyCNN',
    subtitle: 'سريع وخفيف',
    description: 'شبكة التفافية صغيرة وسريعة للتدريب من الصفر على المعالج أو بطاقة الرسوميات.',
    pretrained: false,
  },
  {
    id: 'resnet_small',
    title: 'ResNet-Small',
    subtitle: 'شبكة متبقية مدمجة',
    description: 'معمارية بوصلات متبقية وتطبيع دفعي تعطي دقة أعلى بدون مكتبات خارجية.',
    pretrained: false,
  },
  {
    id: 'mobilenet_small',
    title: 'MobileNet-Lite',
    subtitle: 'كفاءة عالية للحافة',
    description: 'معمارية بالتفاف منفصل العمق خفيفة الوزن وسريعة في الاستدلال.',
    pretrained: false,
  },
  {
    id: 'resnet18',
    title: 'ResNet-18',
    subtitle: 'torchvision · مدعوم بأوزان جاهزة',
    description: 'معمارية قياسية للرؤية الحاسوبية تدعم التدريب من الصفر أو نقل التعلم بأوزان ImageNet.',
    pretrained: true,
    requiresTorchvision: true,
  },
  {
    id: 'mobilenet_v3_small',
    title: 'MobileNetV3-Small',
    subtitle: 'torchvision · خفيف وجاهز',
    description: 'معمارية حديثة وخفيفة مع أوزان جاهزة لتحقيق توازن ممتاز بين السرعة والدقة.',
    pretrained: true,
    requiresTorchvision: true,
  },
  {
    id: 'efficientnet_b0',
    title: 'EfficientNet-B0',
    subtitle: 'torchvision · دقة مرتفعة',
    description: 'معمارية عالية الكفاءة لأداء متقدم في تصنيف الصور بأوزان جاهزة أو من الصفر.',
    pretrained: true,
    requiresTorchvision: true,
  },
];

export const AUDIO_ARCH_CARDS: MediaArchCard[] = [
  {
    id: 'audio_cnn',
    title: 'AudioCNN-2D',
    subtitle: 'طيف ترددي سريع',
    description: 'شبكة التفافية ثنائية الأبعاد على المخطط الطيفي STFT، سريعة ومناسبة لمعظم المهام.',
    pretrained: false,
  },
  {
    id: 'audio_resnet',
    title: 'AudioResNet',
    subtitle: 'وصلات متبقية للطيف',
    description: 'شبكة متبقية عميقة على المخطط الطيفي لالتقاط التفاصيل الدقيقة في الصوت.',
    pretrained: false,
  },
  {
    id: 'audio_crnn',
    title: 'AudioCRNN',
    subtitle: 'التفافي + GRU زمني',
    description: 'يجمع بين استخلاص السمات الترددية وتتبع التسلسل الزمني للكلمات والأحداث الصوتية.',
    pretrained: false,
  },
  {
    id: 'audio_cnn1d',
    title: 'WaveCNN-1D',
    subtitle: 'مباشر على الموجة الصوتية',
    description: 'يتعلم مباشرة من الموجة الصوتية الخام دون الحاجة للتحويل الطيفي.',
    pretrained: false,
  },
];

export const AUDIO_TASK_OPTIONS = [
  { value: 'sound_classification', label: 'تصنيف الأصوات والأحداث الصوتية' },
  { value: 'keyword_spotting', label: 'تمييز الكلمات والأوامر الصوتية' },
  { value: 'speech_emotion', label: 'تصنيف المشاعر والنبرة الصوتية' },
];

export const AUDIO_LANGUAGE_OPTIONS = [
  { value: 'ar', label: 'العربية' },
  { value: 'en', label: 'الإنجليزية' },
  { value: 'multi', label: 'متعدد اللغات' },
  { value: 'non_speech', label: 'أصوات غير كلامية (بيئية / موسيقية)' },
];

export const AUDIO_DIALECT_OPTIONS = [
  { value: 'عام', label: 'عام / غير محدد' },
  { value: 'خليجي', label: 'خليجي' },
  { value: 'نجدي', label: 'نجدي' },
  { value: 'حجازي', label: 'حجازي' },
  { value: 'فصحى', label: 'فصحى' },
  { value: 'مصري', label: 'مصري' },
  { value: 'شامي', label: 'شامي' },
  { value: 'مغاربي', label: 'مغاربي' },
];

export const MEDIA_OPTIMIZER_OPTIONS = [
  { value: 'adamw', label: 'AdamW (موصى به)' },
  { value: 'adam', label: 'Adam' },
  { value: 'sgd', label: 'SGD + Momentum' },
];

export const MEDIA_LOSS_OPTIONS = [
  { value: 'cross_entropy', label: 'Cross Entropy (قياسي)' },
  { value: 'label_smoothing', label: 'Label Smoothing (يقلل فرط التخصيص)' },
  { value: 'focal', label: 'Focal Loss (مناسب للفئات غير المتوازنة)' },
];

export const DETECT_ARCH_CARDS: MediaArchCard[] = [
  {
    id: 'tinydet',
    title: 'TinyDet',
    subtitle: 'خفيف للمعالج وذاكرة 4GB',
    description: 'كاشف مدمج يعمل على المعالج أو بطاقة محدودة الذاكرة، مناسب للتدريب من الصفر.',
    pretrained: false,
  },
  {
    id: 'fasterrcnn_mobilenet',
    title: 'Faster R-CNN MobileNet',
    subtitle: 'torchvision · أدق وأثقل',
    description: 'معمارية اكتشاف عناصر من torchvision تدعم التدريب من الصفر أو أوزاناً جاهزة عند توفر المكتبة.',
    pretrained: true,
    requiresTorchvision: true,
  },
];
