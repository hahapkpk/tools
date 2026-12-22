/*
 * 墨迹天气 · 广告素材拦截（http-request 短路）
 * ------------------------------------------------------------------
 * 背景：profile 里的 [Map Local] 规则实测完全不命中（cdn.moji.com/adoss
 * 的 png 仍返回 2112 字节真实图片，本该是 43 字节 1px GIF），
 * 所以素材类拦截改用 http-request 脚本，在请求阶段直接 abort。
 *
 * 只中断广告素材，不碰业务资源：
 *   cdn.moji.com/adoss/        墨迹广告对象存储（开屏图/视频）
 *   img1/img2.360buyimg.com    京东开屏素材
 *   ilce.alicdn.com           阿里妈妈素材
 *   a1.alibabausercontent.com  阿里投放素材
 *   content-understand-strategy.sm.cn  神马投放素材
 *   image.uczzd.cn             UC 全站素材位
 *   img-x.jd.com               京东信息流素材
 */

(function () {
  $done({ abort: true });
})();
