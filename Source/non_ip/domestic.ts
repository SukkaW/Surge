import type { DNSMapping } from './direct';

export const DOMESTICS: Record<string, DNSMapping> = {
  ALIBABA: {
    hosts: {},
    dns: 'https://dns.alidns.com/dns-query',
    realip: false,
    ruleset: true,
    domains: [
      'uc.cn',
      // 'ucweb.com', // UC International
      'alibaba.com',
      '+ialicdn.com',
      '+myalicdn.com',
      '+alidns.com',
      '+aliimg.com',
      'aliyun.com',
      '+aliyuncs.com',
      '+alikunlun.com',
      '+alikunlun.net',
      '+cdngslb.com',
      'alipay.com',
      'alipay.cn',
      'alipay.com.cn',
      'alipaydev.com',
      'alibaba-inc.com',
      '+alibabausercontent.com',
      '+alibabadns.com',
      'alibabachengdun.com',
      'alipan.com',
      'aliyundrive.com',
      'alimama.com',
      'cainiao.com',
      'cainiao.com.cn',
      'cainiaoyizhan.com',
      'guoguo-app.com',
      'etao.com',
      'yitao.com',
      '1688.com',
      'amap.com',
      'gaode.com',
      'autonavi.com',
      'dingtalk.com',
      'mxhichina.com',
      'soku.com',
      'tb.cn',
      'taobao.com',
      'taobao.org',
      '+taobaocdn.com',
      '+tbcache.com',
      'tmall.com',
      // 'tmall.hk',
      'goofish.com',
      'xiami.com',
      'xiami.net',
      'youku.com',
      'tudou.com',
      'ele.me',
      '+elemecdn.com',
      'feizhu.com',
      'taopiaopiao.com',
      'fliggy.com',
      'alibtrip.com',
      'koubei.com',
      'mybank.cn',
      'mmstat.com',
      'uczzd.cn',
      'iconfont.cn',
      'freshhema.com',
      'freshippo.com',
      'hemamax.com',
      'hemaos.com',
      'hemashare.cn',
      'shyhhema.com',
      'sm.cn',
      'alios.cn',
      'wandoujia.com',
      '9game.cn',
      'aligames.com',
      '25pp.com',
      '+aliapp.org',
      'tanx.com',
      'hellobike.com',
      '+hichina.com',
      '+yunos.com',
      '+nlark.com',
      '+yuque.com',
      'quark.cn',

      '+geovisearth.com' // tiles.geovisearth.com, tiles{1~3}.geovisearth.com
    ],
    cdn_download_domains: [
      'alicloudccp.com',
      'aliyundrive.net',
      '+ykimg.com',
      '+cibntv.net',
      '$mirrors.aliyun.com',
      // Alibaba Cloud OSS (Mainland China)
      '+oss-cn-hangzhou.aliyuncs.com',
      '+oss-cn-shanghai.aliyuncs.com',
      '+oss-cn-beijing.aliyuncs.com',
      '+oss-cn-shenzhen.aliyuncs.com',
      '+oss-cn-guangzhou.aliyuncs.com',
      '+oss-cn-chengdu.aliyuncs.com',
      // Bilibili Aliyun CDN
      '$upos-sz-mirrorali.bilivideo.com',
      '$upos-sz-estgoss.bilivideo.com'
    ],
    cdn_download_domains_global: [
      'npmmirror.com'
    ]
  },
  TENCENT: {
    hosts: {},
    dns: 'https://doh.pub/dns-query',
    realip: false,
    ruleset: true,
    domains: [
      // 'dns.pub',
      // 'doh.pub',
      // 'dot.pub',
      '+qcloud.com',

      '+igamecj.com', // apex domain no DNS resolution
      'myapp.com',
      '+myqcloud.com',
      'dnspod.com',
      'qq.com',
      'qq.com.cn',
      // 'qq.wang',
      // 'qqmail.cn', // not owned by QQ, is sold on hichina.com
      '+qqmail.com',
      'qzone.com',
      'tencent-cloud.cn',
      '+tencent-cloud.net',
      '+tencent-cloud.com', // apex doain resolve to 0.0.0.1 by DNSPod public DNS
      'tencent.com',
      'tencent.com.cn',
      'tencentmusic.com',
      'weixinbridge.com',
      'weixin.com',
      // 'wechat.com', exclude `sgshort.wechat.com`
      'weiyun.com',
      'soso.com',
      'sogo.com',
      'sogou.com',
      '+sogoucdn.com',
      '+roblox.cn', // main domain is redirected to roblox.qq.com, only subdomain no redirect
      'robloxdev.cn',
      'wegame.com',
      'wegame.com.cn',
      'wegameplus.com',
      '+tencentcs.cn',
      '+qcloudimg.com',
      'dnspod.cn',
      'anticheatexpert.com',
      '$url.cn',
      '+dnsv1.com',
      'coding.net',
      '+codehub.cn',
      'cnb.cool',
      'webank.com'
    ],
    cdn_download_domains: [
      '+gtimg.cn',
      '+gtimg.com.cn',
      '+gdtimg.com',
      '+idqqimg.com',
      '+udqqimg.com',

      'cdn-go.cn',
      '+qlivecdn.com',
      '+tcdnlive.com',
      '+smtcdns.net',
      // Tencent Video & WeChat Video Channels
      '+apdcdn.tc.qq.com',
      '$mpvideo.qpic.cn',
      '$vweixinthumb.tc.qq.com',
      '+wxlivecdn.com',
      // Tencent / WeGame Downloads
      '$down.qq.com',
      '$dldir1.qq.com',
      '$dldir1v6.qq.com',
      '$down-update.qq.com',
      '$wegame.gtimg.com',
      '+werepository.com.cn',
      // Tencent Weiyun
      '$dl-sh.weiyun.com',
      '$dl-gz.weiyun.com',
      '$dl-tj.weiyun.com',
      '$dl-ct.weiyun.com',
      // Tencent Cloud COS (Mainland China)
      '+cos.ap-guangzhou.myqcloud.com',
      '+cos.ap-shanghai.myqcloud.com',
      '+cos.ap-beijing.myqcloud.com',
      '+cos.ap-nanjing.myqcloud.com',
      '+cos.ap-chengdu.myqcloud.com',
      '+cos.ap-chongqing.myqcloud.com',
      // Mirror
      '$mirrors.cloud.tencent.com',
      // QQ Music
      '+stream.qqmusic.qq.com',
      '$aqqmusic.tc.qq.com'
    ],
    cdn_download_domains_global: [
      '+qlogo.cn',
      '+qpic.cn',
      '+gtimg.com',

      'video.qq.com'
    ]
  },
  BILIBILI: {
    dns: 'https://doh.pub/dns-query',
    hosts: {},
    realip: false,
    ruleset: true,
    domains: [
      // '$upos-sz-mirrorcoso1.bilivideo.com', // already included in bilivideo.com
      // '$upos-sz-estgcos.bilivideo.com', // already included in bilivideo.com, tencent cloud cdn
      '$acg.tv',
      '$b23.tv',
      'bilibili.cn',
      'bilibili.com',
      // 'bilibili.tv',
      '+biliapi.com',
      '+biliapi.net',
      // 'biligame.cn', // not owned by bilibili, was put on sale by ename
      'biligame.com',
      '+biligame.net', // subdomain only
      'bilicomic.com',
      'bilicomics.com' // m wap version of bilicomic
      // 'bilibilipay.cn', // not owned by bilibili
      // 'bilibilipay.com', // not owned by bilibili
    ],
    cdn_download_domains: [
      '+acgvideo.com',
      '+bilivideo.cn',
      '+bilivideo.net',
      '+bilicdn1.com',
      '+bulicdn2.com'
    ],
    cdn_download_domains_global: [
      'hdslb.com',
      'biliimg.com',
      '+bilivideo.com'
    ]
  },
  XIAOMI: {
    dns: 'https://doh.pub/dns-query',
    hosts: {},
    realip: false,
    ruleset: true,
    domains: [
      'mi.com',
      'duokan.com',
      'miwifi.com',
      '+xiaoaisound.com', // only subdomains
      '+xiaomixiaoai.com', // only subdomains
      '+mijia.tech', // only subdomains
      'miui.com',
      'xiaomi.com',
      'xiaomi.cn',
      'xiaomi.net',
      'xiaomiev.com',
      'xiaomiyoupin.com',
      'gorouter.info',
      'mipay.com'
    ],
    cdn_download_domains: [
      '+mi-fds.com',
      '+mifile.cn',
      '+mi-img.com',
      '+mi-idc.com',
      // Xiaomi / MIUI / HyperOS OTA
      '$bigota.d.miui.com',
      '$hugeota.d.miui.com',
      '$ultimateota.d.miui.com',
      '$cdnorg.d.miui.com'
    ]
  },
  BYTEDANCE: {
    dns: '180.184.2.2',
    hosts: {},
    realip: false,
    ruleset: true,
    domains: [
      'bytedance.com',
      '+toutiaocloud.com',
      'toutiaopage.com',
      'feiliao.com',
      'iesdouyin.com',
      '+pstatp.com',
      'snssdk.com',
      '+bytegoofy.com',
      'toutiao.com',
      'feishu.cn',
      'feishu.net',
      '+feishucdn.com',
      '+feishupkg.com',
      'baike.com',
      'zjurl.cn',
      'okr.com',
      'douyin.com',
      'amemv.com',
      'douyinpay.com',
      'huoshan.com',
      'doubao.com',
      'coze.cn',
      'wukong.com',
      'ixigua.com',
      '+byted-static.com',
      'volces.com', // Use hichina.com NS
      'baike.com',

      'feelgood.cn',
      'volcengine.com',
      '+bytetcc.com', // Use hichina.com NS
      '+bytednsdoc.com', // Uses alidns.com NS
      '+bdurl.net', // Uses alidns.com NS
      '+ibytedapm.com', // China NS
      'oceanengine.com',
      '+edge-byted.com',
      // Done Che Di
      'dongchedi.com',
      'dcarstatic.com',
      'dcarimg.com',
      'dcarapi.com',
      // PiPiXia
      'pipix.com',
      'xiaoxiaapi.com'
    ],
    cdn_download_domains: [
      '+bytecdn.cn',
      '+volccdn.com',
      '+toutiaoimg.com',
      '+toutiaoimg.cn',
      '+toutiaostatic.com',
      '+huoshanstatic.com',
      'huoshanzhibo.com',

      '+volccdn.com',

      '+byteimg.com', // Uses alidns.com NS
      '+byteacctimg.com', // Uses alidns.com NS
      '+byteeffecttos.com', // Use hichina.com NS
      '+bytescm.com', // Use alidns.com NS
      '+bytetos.com', // Use alidns.com NS

      '+zjcdn.com',
      '+zijieapi.com',
      '+toutiaovod.com',
      '+douyincdn.com',
      '+douyinliving.com',
      '+douyinvod.com',
      '+douyinpic.com',
      '+douyinstatic.com',
      '+ixiguavideo.com',
      '+ixgvideo.com',
      '+volcvideo.com',
      '+bytecdntp.com', // hichina.com NS
      'dcarlive.com',
      'dcarvod.com',
      'ppxvod.com',
      // rsproxy
      'rsproxy.cn',
      '$mirrors.volces.com',
      // PiPiXia
      'ppximg.com',
      'ppxstatic.com'
    ]
  },
  BAIDU: {
    dns: '180.76.76.76',
    hosts: {},
    realip: false,
    ruleset: true,
    domains: [
      '91.com',
      'hao123.com',
      'baidu.cn',
      'baidu.com',
      'iqiyi.com',
      '+baidubcr.com',
      '+yunjiasu-cdn.net',
      'tieba.com',
      'dwz.cn',
      'zuoyebang.com',
      'zybang.com',
      'xiaodutv.com',
      '+duapp.com'
    ],
    cdn_download_domains: [
      '+baidubce.com',
      '+baiducontent.com',
      '+baidustatic.com',
      '+bdstatic.com',
      '+bdimg.com',
      '+bcebos.com',
      '+bcelive.com',
      '+baidupcs.com',

      '+shifen.com',
      '+jomodns.com',
      '+bdydns.com',

      '+jomoxc.com', // Baidu PCDN, of sort
      '+antpcdn.com', // Baidu PCDN
      // iQiyi
      '+71edge.com',
      '+71edge.net',
      '+iqiyipic.com',
      '+qiyipic.com',
      '+ppsimg.com',

      // Bilibili Baidu CDN
      '$upos-sz-mirrorbd.bilivideo.com',
      '$upos-sz-mirrorbdb.bilivideo.com',
      '$upos-sz-mirrorbos.bilivideo.com'
    ]
  },
  QIHOO360: {
    hosts: {},
    dns: 'https://doh.360.cn/dns-query',
    realip: false,
    ruleset: true,
    domains: [
      '+qhmsg.com',
      '+qhstatic.com',
      '+qihucdn.com',
      '360.com',
      '360.cn',
      '360.net',
      '360safe.com',
      '360os.com',
      '+360webcache.com',
      '360kuai.com',
      'so.com',
      'haosou.com',
      'yunpan.cn',
      'yunpan.com',
      'yunpan.com.cn',
      '+qh-cdn.com',
      'baomitu.com',
      'qiku.com',
      '360simg.com'
    ],
    cdn_download_domains: [
      '+qhupdate.com',
      '+360tpcdn.com'
    ]
  }
};

/**
 * This should only be used to build AdGuardHome
 *
 * Note that Surge only supports UDP 53 or Hosts as the bootstrap server of domain DoH
 */
export const DOH_BOOTSTRAP: Record<string, DNSMapping> = {
  ALIBABA: {
    hosts: {
      'dns.alidns.com': ['223.5.5.5', '223.6.6.6', '2400:3200:baba::1', '2400:3200::1']
    },
    realip: false,
    ruleset: false,
    dns: 'quic://223.5.5.5:853',
    domains: [
      '$dns.alidns.com'
    ]
  },
  DNSPOD: {
    hosts: {
      // 'dot.pub': ['120.53.53.53', '1.12.12.12'],
      // 'doh.pub': ['120.53.53.53', '1.12.12.12']
      // 'dns.pub': ['120.53.53.53', '1.12.12.12']
    },
    realip: false,
    ruleset: false,
    dns: '119.29.29.29',
    domains: [
      '$dot.pub',
      '$doh.pub',
      '$dns.pub'
    ]
  },
  QIHOO360: {
    hosts: {
      // dot.360.cn
      // doh.360.cn

      // sdns.360.net
      // dns.360.cn CNAME sdns.360.net

      // dns.360.net
      // doh.360.net CNAME dns.360.net
      // dot.360.net CNAME dns.360.net
    },
    realip: false,
    ruleset: false,
    // Surge only supports UDP 53 or Hosts as the bootstrap server of domain DoH
    dns: '101.198.198.198', // 'https://101.198.198.198/dns-query', // https://101.198.199.200/dns-query
    domains: [
      // '$dns.360.cn',
      // '$dot.360.cn',
      '$doh.360.cn'

      // '$sdns.360.net',

      // '$dns.360.net',
      // '$dot.360.net',
      // '$doh.360.net'
    ]
  }
};

export const AdGuardHomeDNSMapping = {
  system: ['udp://10.10.1.1:53'],
  'https://doh.pub/dns-query': ['https://doh.pub/dns-query'],
  'https://dns.alidns.com/dns-query': ['https://dns.alidns.com/dns-query'],
  'https://doh.360.cn/dns-query': ['https://doh.360.cn/dns-query'],
  '180.76.76.76': ['udp://180.76.76.76'],
  '180.184.2.2': ['udp://180.184.2.2', 'udp://180.184.1.1']
};
