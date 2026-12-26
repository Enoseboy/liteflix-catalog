"""Entirely synthetic response objects; no real names, media URLs or access."""
import json
OAI_PAGE = b'''<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/" xmlns:oi="http://openimages.eu/oi"><ListRecords><record><header><identifier>oai:openimages.eu:999999999900</identifier><datestamp>2014-01-01</datestamp></header><metadata><oi:media><oi:title>Synthetic history programme</oi:title><oi:type>Video</oi:type><oi:duration>PT18M</oi:duration><oi:extent>PT18M</oi:extent><oi:license>http://creativecommons.org/publicdomain/mark/1.0/</oi:license></oi:media></metadata></record><resumptionToken>fixture-token-1</resumptionToken></ListRecords></OAI-PMH>'''
OAI_LAST = b'''<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"><ListRecords><record><header status="deleted"><identifier>oai:openimages.eu:999999999900</identifier></header></record></ListRecords></OAI-PMH>'''
def fixture_reader(provider,host,path):
    if provider=="open-images": body=OAI_LAST if "resumptionToken=" in path else OAI_PAGE
    elif provider=="blender":
        body=json.dumps({"total":1,"data":[{"uuid":"00000000-0000-4000-8000-000000000001","name":"Synthetic animation collection","duration":360,"isLocal":True,"privacy":{"id":1},"account":{"host":"video.blender.org","name":"blender"},"channel":{"host":"video.blender.org","name":"blender_open_movies"}}]}).encode()
    else: body=json.dumps({"collection":{"metadata":{"total_hits":1},"items":[{"data":[{"media_type":"video","nasa_id":"SYNTHETIC TEST ID","title":"Synthetic astronomy lecture"}]}]}}).encode()
    return body,{"http_status":200,"metadata_bytes":len(body),"elapsed_ms":0,"fixture_transport":True}
