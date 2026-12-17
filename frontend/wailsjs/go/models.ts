export namespace kairoapp {
	
	export class ImportedDoc {
	    id: string;
	    title: string;
	    rel_path: string;
	    kind: string;
	
	    static createFrom(source: any = {}) {
	        return new ImportedDoc(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.rel_path = source["rel_path"];
	        this.kind = source["kind"];
	    }
	}

}

