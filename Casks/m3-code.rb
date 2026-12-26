cask "m3-code" do
  version "0.1.60"
  sha256 "332d61f00ef2b73b4003bd505deb418dc426ae87f227067dc63a274513973343"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
