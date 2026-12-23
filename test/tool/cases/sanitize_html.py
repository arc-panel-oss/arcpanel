"""func/internal/sanitize_html.php: the text of a notification."""

COMMAND = ["{php}", "{src}/func/internal/sanitize_html.php"]
TOOL = ["sanitize-html"]
URLS = [
    "https://example.com/a?b=c#d", "http://example.com", "HTTP://Example.com:080/", "/list/web/", "list/web", "#top", "?a=1", "?a#b", "?#", "//example.com/x", "//", "///", "/", "",
    "0", "mailto:a@example.com?body=a%0D%0Ab", "mailto:a%0Ab@example.com", "tel:+841234", "tel:1 2", "javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)",
    "java\nscript:alert(1)", "data:text/html,x", "vbscript:x", "ftp://example.com", "http:/example.com", "http:///example.com", "http:example.com", "https:\\\\example.com",
    "http://us:pw@example.com/", "http://us@ex@ample.com/", "http://@example.com/", "http://:p@h.com", "http://example.com:99999/", "http://example.com:8a/", "http://example.com:/",
    "http://[::1]/", "http://[::1]:80/", "http://[::g]/", "http://[fe80::1%eth0]/", "http://[fe80::1%25eth0]/", "http://[::1%eth0]/", "http://[v7.a:b]/", "http://[v4.a]/", "http://[v1f.x]/",
    "http://[::1]x/", "http://[a", "http://b\u00fccher.example/", "http://a%62c.com/", "http://a%zz.com/", "http://a_b.com/", "http://a\"b.com", "http://a b.com/", "http://a.com/x y",
    "http://a.com?x y", "/x y", " /x", "a:b", "a/b:c", "a:b/c", ":x", ":x/y", "http://a.com/%0a", "http://a.com/%e2%80%8b", "http://a.com/%E2%80%AE", "http://a.com/\u202e", "http://a.com/\u00a0",
    "http://a.com/%ff", "http://a.com/?q=%09", "http://a.com/#%0D", "http://0/", "http:///", "http://", "https:", "http://a.com/`x`", "http://a.com/'\"<>", "view-source:http://a.com", "mailto:",
    "http://a.com/\u00e9", "http://1.2.3.4/", "http://1.2.3.400/", "x y:z", "http://a.com/\x7f", "h\u00e9:x", "/a%5Cb", "/%", "1:2", "http://a.com:80:90/",
]
TEXTS = [
    "", " ", "\n", "plain", "a < b & c > d \"e\" 'f' + = @ `g`", "&lt;b&gt; &amp;amp; &nbsp;| &eacute; &#64; &#x41; &unknown; &copy", "\uff1cb\uff1e \uff0b\uff1d\uff20\uff40",
    "<b>bold</b><i>it</i><script>alert(1)</script><style>x{}</style>x", "<p class=\"a b\" id=x onclick=y style=z>t</p>", "<div class=a>x</div><span class='b'>y</span>",
    "<p>one<p>two<br>three<hr>four", "<ul><li>a<li>b</ul>", "<b><i>x</b>y</i>z", "<table><tr><td>a</table>", "<table>x<tr><td>y</table>", "<td>x</td>", "<!-- c -->a<!--x", "<?php echo 1 ?>x",
    "<![CDATA[x]]>", "<h1>a</h1><h2 title=\"x\">b</h2>", "<img src=/a.png alt=x>", "<img src=\"https://e.com/a.png\" alt='a\"b' width=1 onerror=x>", "<img src=\"data:image/png;base64,AA==\">",
    "<image src=http://e.com/x>", "<form action=/x><input name=a><button>b</button></form>x", "<iframe src=//e.com></iframe>x", "<iframe><p>x", "<svg><a href=x>y</a><p>z", "<math><mi>x</mi></math>y",
    "<svg><script>1</script></svg>x", "<object data=x><p>y</p></object>z", "<embed src=x>y", "<select><option>a</select>b", "<option>a<option>b", "<textarea><b>x</textarea>y", "<title>a</title>b",
    "<meta charset=utf-8>x", "<link rel=x href=y>z", "<base href=//e>x", "<noscript><p>x</noscript>y", "<template><b>x</b></template>y", "<template>x", "<xmp><b>x</xmp>y", "<plaintext><b>x", "<listing>\nx</listing>",
    "<pre>\n\nx</pre>", "<body class=x onload=y>z", "<html lang=x>z", "</body>x", "</html>x", "<frameset><frame></frameset>x", "<head><title>x</title></head>y", "</p>x", "</br>x", "</b>x", "<B>X</B>",
    "<a href=x>1<a href=y>2</a>", "<b title>x</b>", "<b title=''>x</b>", "<b title=`x`>y</b>", "<b title=a title=b>x</b>", "<b TITLE=x data-x=1 aria-label=z>y</b>", "<custom-tag>x</custom-tag>y", "<b/>x", "<br/>x<br></br>",
    "<p>a<div>b</div>c</p>", "<ruby>a<rb>b<rt>c<rp>d</ruby>", "<video src=http://e.com/v controls poster=/x>y</video>", "<audio autoplay src=x></audio>", "<details open><summary>s</summary>t</details>",
    "<area href=/x shape=rect>", "<blockquote cite=/x>y</blockquote>", "<blockquote cite=javascript:x>y</blockquote>", "<q cite='http://e.com'>x</q>", "<keygen>x", "<source src=http://e.com/x srcset=y><track src=/x><wbr>",
    "<button formaction=x type=submit>y</button>", "<marquee>x</marquee>", "<font color=red size=2 face=x>y</font>", "<a href=/x target=_blank rel=noopener>y</a>", "a\r\nb\rc", "a\tb", "a\x01b\x7f", "&#0;&#x0;x", "&#1;&#128;&#xD800;&#x110000;x",
    "<", "<b", "<b title=", "<b title=\"x", "</", "<!", "&", "&#", "&#x;", "<b><b><b>x", "<p>" * 60 + "x", "<b>" * 60 + "x</p>y", "<a href='/x' <b>y", "<<b>x", "<b<i>x", "<1>x", "< b>x", "<dl><dt>a<dd>b", "<nobr>a<nobr>b",
    "<center><big>x</center>y", "<dialog open>x</dialog>", "<menu><menuitem>x</menuitem></menu>", "<table><caption>c</caption><colgroup><col span=2></colgroup><thead><tr><th scope=col>h</table>", "<table><b>x</b></table>",
    "<table><tbody><tr><td><table><tr><td>x", "<h1><h2>x</h1>y", "<li><ul><li>x</ul>y", "<p>x</p></p>y", "<span class='x`y'>z</span>", "<span class=\"\">z</span>", "\U0001f600<b>\U0001f600</b>", "a" * 20000 + "b", "<b>" + "\u00e9" * 10000, "a<b>" + "\u00e9" * 10000,
    b"a\xffb", "<frameset>", "<slot name=x>y</slot>", "<meter value=1 max=2>x</meter>", "<data value=x>y</data>", "<label for=x>y</label><legend>z</legend>", "<fieldset disabled><legend>x</fieldset>",
]


def cases():
    for i, text in enumerate(TEXTS):
        case = {"name": f"text {i} {text[:40]!r}", "args": [text]}
        yield case
    for url in URLS:
        quoted = url.replace("&", "&amp;").replace('"', "&quot;")
        yield {"name": f"link {url!r}", "args": [f'<a href="{quoted}">x</a>']}
        yield {"name": f"media {url!r}", "args": [f'<img src="{quoted}">']}
    for value in ("/a 1x, http://e.com/b 2x", "http://e.com/a,http://e.com/b", "http://e.com/a, http://e.com/b 1x (a,b) c, javascript:x 3x", " , ,", "", "javascript:x",
                  "http://e.com:, 1x", "http://e.com/a\t1x\n,http://e.com/c", "http://e.com/a ( 1x, http://e.com/b", "http://e.com/a 1x,"):
        yield {"name": f"srcset {value!r}", "args": [f'<img srcset="{value}"><a imagesrcset="{value}">x</a>']}
    for value in ("", "_BLANK", "_self", "x", " _self", "_top"):
        yield {"name": f"target {value!r}", "args": [f'<a target="{value}">x</a><map target="{value}" name=n>y</map>']}
    for value in ("", "opener", "noopener", "a  Opener\tb", "a  b", "nofollow"):
        yield {"name": f"rel {value!r}", "args": [f'<a rel="{value}">x</a><p rel="{value}">y</p>']}
    for text in ("<b title='<i >x</b>'>y</b>", "&lt;<b >x", "x0q<b>x</b>x1q", "<X0Qb>x", "<b\x0b>x</b>", "<b", "<!--<b>-->x", "<textarea></b></textarea>x", "<p title='</b>'>x", "<xmp><b ></b></xmp>", "<b>" * 50 + "<p>" * 50):
        yield {"name": f"formatting {text[:40]!r}", "args": [text]}
    yield {"name": "no argument", "args": []}


def generated(random):
    tags = ["b", "i", "p", "p", "div", "a", "span", "ul", "li", "table", "tr", "td", "h1", "br", "script", "style", "svg", "math", "template", "select", "option", "form", "pre", "title", "button", "center", "textarea", "ruby", "rt", "dd", "body", "tbody", "nobr", "font"]
    attributes = [" class=x", " title='a b'", ' href="/x"', " href=http://e.com/?a=1", ' id="1"', " onclick=x", " href='java&#115;cript:x'", ' src="http://e.com/a"', " /", " checked", " srcset='http://e.com/a 1x, /b'", " target=x", " rel='opener a'", " name=x"]
    url = ["http", "https", "mailto", "tel", "javascript", ":", ":", "//", "//", "/", "?", "#", "@", "a.com", "[::1]", "%0a", "%41", "%", " ", "80", "x", "\\", "\u00e9", ".", "&amp;"]
    for _ in range(1600):
        if random.random() < 0.4:
            text = "".join(random.choice(url) for _ in range(random.randint(1, 8)))
            yield {"name": "generated", "args": [random.choice(['<a href="{}">x</a>', '<img src="{}">', '<q cite="{}">x</q>']).format(text)]}
            continue
        parts = []
        for _ in range(random.randint(1, 9)):
            tag = random.choice(tags)
            kind = random.random()
            if kind < 0.5:
                parts.append(f"<{tag}{random.choice(attributes) if random.random() < 0.4 else ''}>")
            elif kind < 0.75:
                parts.append(f"</{tag}>")
            else:
                parts.append(random.choice(["x", "y ", "&lt;", "&", "<", "\n", "<!--c-->", "\u00e9", "\"'"]))
        yield {"name": "generated", "args": ["".join(parts)]}
