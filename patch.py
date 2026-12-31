def sub(f,a,b):
    s=open(f,encoding='utf-8').read(); assert s.count(a)==1,(f,a); open(f,'w',encoding='utf-8').write(s.replace(a,b))
m='app/main.py'
sub(m,'''        build()  # reject bad input before the stream starts
''','''        build()  # reject bad input before the stream starts

        async def model_stream():
            # When the model refuses images (its safety check can be down), drop
            # screenshots and carry on from page text. Attached files stay as sent.
            def ask():
                return router.stream(config, build(), request.state.request_id, "site-test", None)

            try:
                async for item in ask():
                    yield item
                return
            except NoEligibleCandidate:
                shots = [i for i in conversation[base:] if isinstance(i.get("content"), list)]
                if shots:
                    for item in shots:
                        item["content"] = "(The screenshot could not be processed. Use the page text instead and say you could not view it.)"
                elif any(isinstance(i.get("content"), list) and any(p.get("type") != "text" for p in i["content"])
                         for i in conversation):
                    raise NoEligibleCandidate(
                        "safety_check_unavailable",
                        "The request with your image or video failed. Image checking may be down, so try again later or send text only.",
                        503,
                    )
                else:
                    raise
            async for item in ask():
                yield item
''')
sub(m,'async for _, delta in router.stream(config, build(), request.state.request_id, "site-test", None):','async for _, delta in model_stream():')
