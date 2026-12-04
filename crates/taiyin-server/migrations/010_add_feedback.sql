-- 用户反馈：把「用户说哪里不对」变成「我们能复现的行」。
--
-- ## 为什么不是一张只有 (message, created_at) 的表
--
-- 只收一段文字，等于把复现成本又推回给维护者：「点了没反应」——哪个页面？
-- 什么浏览器？手机还是电脑？当时控制台报了什么？这些都要再问一轮，
-- 而十有八九问不到（用户已经走了）。
--
-- 所以这里把**现场**一起存下来：路由、语言、视口、UA、版本号、控制台错误
-- 与失败请求（JSON）、可选截图。代价是表更宽，收益是「打开一条就能判断
-- 是不是真 bug」。
--
-- ## 截图为什么单独一列、不进 context
--
-- context 是给人扫一眼的短 JSON（几百字节）；截图是 base64 文本，能到
-- 1.5 MB。塞进 JSON 里会让「列表接口」每次都想把它读出来，而列表只需要
-- 知道「有没有图」。单独成列，列表查询就能明确不 SELECT 它。
CREATE TABLE IF NOT EXISTS feedback (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- bug / idea / content / other。用 TEXT 而不是 enum 类型：
    -- 加一类不值得一次 ALTER TYPE，校验放在应用层。
    kind TEXT NOT NULL,
    message TEXT NOT NULL,
    -- 可选联系方式：留了能回访，不留也能提交（不强求登录）
    contact TEXT,
    route TEXT NOT NULL DEFAULT '',
    locale TEXT NOT NULL DEFAULT '',
    app_version TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    viewport TEXT NOT NULL DEFAULT '',
    -- {consoleErrors:[...], failedRequests:[...], ...}，服务端限长 16 KB
    context JSONB NOT NULL DEFAULT '{}'::jsonb,
    -- 形如 `data:image/jpeg;base64,...`；NULL 表示没附截图
    screenshot TEXT,
    -- 指纹 = sha256(kind|route|归一化正文)。用来把「同一条反馈被重复提交」
    -- 归到一起（双击、网络重试、用户回头再交一次），列表里显示「第 N 次」。
    --
    -- 它**不做语义聚类**：两个人用不同措辞描述同一个 bug，指纹不同。
    -- 要那种聚合得靠人工看，硬做会把两件事并成一件。
    fingerprint TEXT NOT NULL,
    -- new / triaged / fixed / wontfix：只给维护者用，不影响提交
    status TEXT NOT NULL DEFAULT 'new'
);

-- 管理端默认按时间倒序翻，"只看新反馈" 也走这条索引。
CREATE INDEX IF NOT EXISTS feedback_created_idx ON feedback (created_at DESC);

-- 计数窗口函数按指纹分组，这条索引让它不必全表排序。
CREATE INDEX IF NOT EXISTS feedback_fingerprint_idx ON feedback (fingerprint);

-- 按状态筛（"还有多少条 new"）是每天都会做的查询。
CREATE INDEX IF NOT EXISTS feedback_status_idx ON feedback (status, created_at DESC);
