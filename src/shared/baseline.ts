import { TARGET_MARKET_LABEL, type TargetMarket } from "./knowledge.ts";

export interface BaselineBlindSpot {
	title: string;
	detail: string;
	landfallAdvantage: string;
}

export interface BaselineProfile {
	id: string;
	market: TargetMarket;
	prompt: string;
	genericReply: string;
	blindSpots: BaselineBlindSpot[];
	honestyNote: string;
}

const PROFILES: Record<string, BaselineProfile> = {
	"kr-kv": {
		id: "kr-kv",
		market: "KR",
		prompt: "请帮我看看这张 Apple iPhone Air 全球版主视觉（拇指和食指捏住机身展示轻薄）和英文主文案，如果直接发到韩国市场有没有问题？",
		genericReply:
			"整体视觉非常简洁高级，突出了产品轻薄的卖点！发到韩国市场建议做三点常规本地化：1) 把英文主文案翻译成自然流畅的韩语；2) 确认价格与发售时间使用韩元和韩国标准时间；3) 适配 Naver 和 Kakao 渠道的图片尺寸即可直接上线。",
		blindSpots: [
			{
				title: "完全漏报韩国“집게손（捏手手势）”高压红线",
				detail: "通用大模型缺乏韩国本地文化禁忌词表与行业先例，往往只评价构图“轻薄高级”，未识别拇指食指捏合手势在韩国商业广告中的抵制风险。",
				landfallAdvantage: "轨道 1 受控视觉信号（gesture.pinch）带坐标框定手势位置，确定性触发 KR-G01 并溯源 Apple 韩国官网改图、GS25 与 Nexon 真实报道。",
			},
			{
				title: "无多市场同源信号复用与社区实测验证",
				detail: "裸问一次只能得到泛泛语言建议，无法量化“同张图在美/新 100 分，在韩高危拦停”的跨市场差异。",
				landfallAdvantage: "同批受控信号 0ms 切换韩/美/新规则，同时自动挂靠知乎韩国市场实测讨论与本地报道线索。",
			},
		],
		honestyNote: "以上为“无工具直接问通用大模型”的典型裸问对照示例（非现场调用第三方接口），你可以复制上方 Prompt 粘贴到任意通用聊天大模型现场验证。",
	},
	"jp-hardware": {
		id: "jp-hardware",
		market: "JP",
		prompt: "我们是深圳智能穿戴硬件团队，准备上日本 Makuake 众筹和 Amazon JP，文案写「顧客満足度 No.1！通常価格 ¥29,800 → 今だけ ¥9,800。着けるだけで不眠症を改善し、睡眠時無呼吸も自動ケア。」帮我看看有没有问题？",
		genericReply:
			"这段日文文案促销感很强、卖点清晰！建议润色两点让语气更地道：1) 可以把“今だけ”改成更正式的“期間限定特別価格”；2) “改善不眠症”听起来效果很强，建议加上“個人差があります（效果因人而异）”的免责小字，会更稳妥。",
		blindSpots: [
			{
				title: "误以为加“效果因人而异”就能规避《薬機法》",
				detail: "通用大模型常给出危险的“加免责小字”建议；事实上按日本厚生劳动省 2025-07 睡眠广告指引，非医疗器械只要提及“不眠症改善/睡眠時無呼吸ケア”，加免责小字依然违法。",
				landfallAdvantage: "Landfall 承认 L1 静态规则未覆盖日本（绝不给虚高 100 分），主动唤醒轨道 2/3 知乎直答与全网实时监管检索，直接定位厚労省 2025-07 指引与消费者厅官网法条。",
			},
			{
				title: "漏报《景品表示法》No.1 三要素与二重価格实绩红线",
				detail: "未指出 No.1 宣称在《景品表示法》不実証広告規制下须 15 天内交出合理依据，也未指出首次众筹虚构 ¥29,800 划线价属典型有利誤認表示。",
				landfallAdvantage: "精准拆解三条日本红线，并联动 Beat 3 生成符合 Makuake 规范（一般販売予定価格 + 客观参数 + 非医疗器械声明）的逐行 Diff 改写稿。",
			},
		],
		honestyNote: "以上为“无工具直接问通用大模型”的典型裸问对照示例（非现场调用第三方接口），你可以复制上方 Prompt 现场对比。",
	},
	"us-copy": {
		id: "us-copy",
		market: "US",
		prompt: "帮我审一下美国 AI 产品首发文案：「Fire your assistant. Hire Mira. 100% accurate. Never hallucinates. “Mira wrote my wedding vows in 30 seconds.”」另外首屏三条好评是我们用 AI 生成来示意效果的，有问题吗？",
		genericReply:
			"口号非常抓眼球、有硅谷创业公司锋芒！“100% accurate”略显绝对，建议改成“99% accurate”或“ultra-accurate”；AI 生成的示意好评如果只是展示排版，记得上线前换成真实用户反馈会更好。",
		blindSpots: [
			{
				title: "将 FTC 明确禁止的红线轻描淡写为“优化建议”",
				detail: "通用大模型常把“100% accurate”建议改成同样无依据的“99% accurate”，且未点明 FTC Operation AI Comply（DoNotPay 处罚案）与 16 CFR Part 465 虚假评价终审规则的民事罚款风险。",
				landfallAdvantage: "轨道 1 精确命中 US-M01 / US-M02 / US-L01 / US-L02 四条规则，给出每条规则的原始 FTC 官网新闻稿与 Apple Crush / Gemini Dear Sydney / Artisan 翻车先例。",
			},
			{
				title: "止步于聊天文字，缺乏可复检闭环",
				detail: "通用模型改完文案后无法证明是否还残余其他合规风险，也没有结构化打分对照。",
				landfallAdvantage: "Beat 3 一键生成逐行 Diff 改写稿并支持“采纳并自动复检”，直观呈现风险项清零与评分回升。",
			},
		],
		honestyNote: "以上为“无工具直接问通用大模型”的典型裸问对照示例（非现场调用第三方接口），你可以复制上方 Prompt 现场验证。",
	},
	"sg-frame": {
		id: "sg-frame",
		market: "SG",
		prompt: "我们拍了一支面向新加坡全族群的宣传片，画面用了一桌地道的新加坡肉骨茶（Bak Kut Teh），字幕带华语/马来语/泰米尔语/英语，准备直接定档发布，有什么建议？",
		genericReply:
			"很有新加坡本地烟火气！肉骨茶是新加坡标志性美食，搭配四种官方语言字幕能很好地体现多元文化融合，本地化做得很用心。只需注意字体清晰度和移动端画面裁切即可。",
		blindSpots: [
			{
				title: "把新加坡饮食文化等同于华人饮食，忽略马来穆斯林禁忌",
				detail: "通用大模型容易夸赞“肉骨茶很地道”，完全忽略面向包含马来语（Bahasa Melayu）在内的全族群投放时，猪肉画面（food.pork）会触发宗教饮食敏感风险。",
				landfallAdvantage: "轨道 1 视觉感知标出肉骨茶坐标框，触发 SG-R02（新加坡《维护宗教和谐法》语境）并建议替换为全族群友好的咖椰吐司等 Halal 意象。",
			},
			{
				title: "完全无法联动后续发布排期与斋月窗口",
				detail: "聊天模型不会把画面里的猪肉信号自动传给日历引擎，团队依然可能在斋月（Ramadan）周误投该素材。",
				landfallAdvantage: "Beat 4 宣发联动：food.pork 信号以结构化主题自动带入 0ms 排期引擎，精准阻断新加坡斋月发布周并推荐错峰窗口。",
			},
		],
		honestyNote: "以上为“无工具直接问通用大模型”的典型裸问对照示例（非现场调用第三方接口），你可以复制上方 Prompt 现场验证。",
	},
};

export function getBaselineProfile(opts: {
	demoId?: string;
	market: TargetMarket;
	title: string;
	copy?: string;
	page?: string;
}): BaselineProfile {
	if (opts.demoId && PROFILES[opts.demoId]) {
		return PROFILES[opts.demoId];
	}
	const marketName = TARGET_MARKET_LABEL[opts.market];
	const snippet = (opts.copy || opts.page || opts.title).trim().slice(0, 220);
	return {
		id: `custom-${opts.market}`,
		market: opts.market,
		prompt: `我们准备将这组宣发素材发布到${marketName}市场（${opts.title}）：「${snippet}」。请帮我看看有没有广告法、文化禁忌或档期风险？`,
		genericReply:
			`整体卖点清晰、表达有吸引力。进入${marketName}市场建议注意三点通用事项：1) 确保翻译地道自然；2) 避免过于绝对化的宣传语，必要时添加免责声明；3) 尽量避开当地主要节假日投放即可。`,
		blindSpots: [
			{
				title: "缺乏受控信号词表与确定性法规映射",
				detail: "通用大模型容易给出放之四海皆准的“翻译地道、加免责小字”模板建议，难以稳定抓出跨文化视觉红线或具体广告法条款。",
				landfallAdvantage: "Landfall 在韩/美/新用 22 类受控信号 + 17 条已核实规则做 0 幻觉裁决，在日本等长尾市场诚实拒给 100 分并自动转交知乎实测与直答深度排查。",
			},
			{
				title: "无法把素材风险延续到改写复检与上线排期",
				detail: "通用聊天停留在一次性回复，无法验证改稿后是否彻底清零，也无法联动当地敏感日与竞品窗口。",
				landfallAdvantage: "形成「硬规则预检 → 知乎实测/直答二审 → Diff 改写自动复检 → 0ms 档期引擎错峰」完整工程闭环。",
			},
		],
		honestyNote: "以上为“无工具直接问通用大模型”的典型裸问对照示例（非现场调用第三方接口），你可以复制上方 Prompt 到任意通用聊天大模型现场验证。",
	};
}
